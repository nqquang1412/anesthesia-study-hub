import { expect, it } from 'vitest';
import {
  formatActionErrorVi,
  formatAndroidSafInterruptedNotice,
  formatBytesVi,
  formatImportErrorVi,
  formatRestoreErrorVi,
  RESTORE_CLEANUP_WARNING_VI,
  RESTORE_ERROR_CODES,
  sanitizeBookLabel,
} from './restoreErrors';

function checkMessage(message: string) {
  expect(message).toMatch(/Hãy [^.!]+/);
  expect(message).not.toMatch(/_|%PDF|[\\/]|\b(?:invalid|archive|error|file|header|payload|failed|unknown|locked|rescue|none|preflight|sync|exam|SQLite|Android|plugin|missing)\b/i);
  expect(message.replace(/\b(?:ZIP|GMHS|PDF)\b/g, '')).not.toMatch(/\b[A-Z]{2,}\b/);
}

it('mọi mã khôi phục đều có hướng xử lý và không đưa chi tiết kỹ thuật lên giao diện', () => {
  const messages = Object.fromEntries(RESTORE_ERROR_CODES.map(code => [code, formatRestoreErrorVi(new Error(code))]));
  for (const message of Object.values(messages)) checkMessage(message);
  expect(messages).toMatchInlineSnapshot(`
    {
      "archive_changed_since_preflight": "Tệp ZIP sao lưu đã thay đổi sau khi kiểm tra. Hãy kiểm tra lại tệp trước khi khôi phục.",
      "book_pdf_mismatch": "Nội dung tệp PDF không khớp với sách trong kho. Hãy chọn đúng bản PDF gốc rồi nhập lại.",
      "book_pdf_missing": "Không tìm thấy tệp PDF gốc của sách trên thiết bị. Hãy kiểm tra lại hoặc nhập lại tệp PDF.",
      "corrupt_backup_database": "Dữ liệu trong bản sao lưu bị hỏng hoặc sai cấu trúc. Hãy chọn bản sao lưu khác.",
      "exam_active": "Đang có bài thi chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ rồi thử lại.",
      "insufficient_disk_space": "Thiết bị không đủ dung lượng trống. Hãy giải phóng dung lượng rồi thử lại.",
      "invalid_backup_archive": "Tệp ZIP sao lưu không hợp lệ hoặc đã bị thay đổi. Hãy chọn bản sao lưu khác.",
      "live_store_changed_recheck": "Dữ liệu trên máy vừa thay đổi. Hãy kiểm tra lại để xem đối chiếu mới nhất.",
      "not_backup_qbank_zip": "Đây là bộ câu hỏi GMHS. Hãy nhập ở Cài đặt, mục Bộ câu hỏi hoặc chọn tệp ZIP sao lưu toàn kho.",
      "not_backup_sync_zip": "Đây là gói đồng bộ. Hãy chọn tệp ZIP sao lưu toàn kho để khôi phục.",
      "overwrite_ack_required": "Kho hiện tại cần xác nhận ghi đè. Hãy đánh dấu ô xác nhận nếu bạn muốn thay thế dữ liệu.",
      "pre_restore_backup_failed": "Không tạo hoặc xác minh được bản sao lưu trước khi khôi phục. Kho hiện tại được giữ nguyên. Hãy kiểm tra dung lượng trống rồi thử lại.",
      "preflight_superseded": "Đã hủy lượt kiểm tra cũ. Hãy xem kết quả kiểm tra mới nhất.",
      "recovery_required": "Kho dữ liệu đang bị khóa ở chế độ Cứu hộ. Hãy chọn bản sao lưu đã xác minh hoặc tệp ZIP sao lưu toàn kho để khôi phục.",
      "rescue_commit_failed": "Không ghi được dữ liệu cứu hộ. Bản sao vẫn được giữ nguyên. Hãy giữ lại bản sao và liên hệ hỗ trợ.",
      "rescue_copy_failed": "Không sao chép được kho đang bị khóa. Dữ liệu gốc chưa thay đổi. Hãy kiểm tra dung lượng trống rồi thử lại.",
      "reserved_backup_name": "Tên hoặc nơi lưu tệp được dành riêng cho ứng dụng. Hãy chọn tên khác và lưu ngoài thư mục dữ liệu.",
      "restore_cancelled": "Đã hủy khôi phục và giữ nguyên kho hiện tại. Hãy chọn lại bản sao lưu nếu muốn tiếp tục.",
      "restore_ticket_expired": "Phiếu xác nhận đã hết hạn sau 10 phút. Hãy kiểm tra lại bản sao lưu.",
      "restore_ticket_not_found": "Phiếu xác nhận không còn hợp lệ hoặc đã được sử dụng. Hãy kiểm tra lại bản sao lưu.",
      "rollback_failed_rescue_preserved": "Không thể hoàn nguyên kho dữ liệu. Ứng dụng đã khóa ghi và chuyển sang chế độ Cứu hộ. Hãy giữ nguyên thư mục cứu hộ và liên hệ hỗ trợ.",
      "stale_store_generation": "Kho dữ liệu vừa chuyển sang thế hệ mới sau khi khôi phục. Hãy mở lại sách hoặc tải lại danh sách.",
      "storage_busy": "Kho dữ liệu đang bận hoặc có tệp đang bị khóa. Hãy đóng tệp đang mở rồi thử lại.",
      "swap_failed_rolled_back": "Khôi phục không thành công. Đã hoàn nguyên kho ban đầu. Hãy đóng các tệp đang mở rồi thử lại.",
      "unsupported_schema_version": "Bản sao lưu dùng cấu trúc dữ liệu chưa được hỗ trợ. Hãy cập nhật ứng dụng hoặc chọn bản tương thích.",
    }
  `);
});

it('chỉ chèn phiên bản và số dung lượng hợp lệ từ lỗi khôi phục', () => {
  const messages = [
    formatRestoreErrorVi('unsupported_schema_version:2'),
    formatRestoreErrorVi('unsupported_schema_version:2', { startupContext: true }),
    formatRestoreErrorVi('unsupported_schema_version:unknown', { startupContext: true }),
    formatRestoreErrorVi('insufficient_disk_space:1024:512'),
    formatRestoreErrorVi('insufficient_disk_space:0:0'),
    formatRestoreErrorVi('recovery_required:corrupt_live_database:none'),
    formatRestoreErrorVi('rollback_failed_rescue_preserved:rescue_01'),
    formatRestoreErrorVi('restore_unknown:private/path'),
    formatRestoreErrorVi('join backup_preflight_zip_dialog failed: internal'),
    formatRestoreErrorVi('join preflight gate failed: internal'),
    formatRestoreErrorVi('Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x0001)'),
    formatRestoreErrorVi('cannot inspect file private/path'),
  ];
  for (const message of messages) checkMessage(message.replace(/\d+(?:[.,]\d+)? (?:[KMG]i?B|B)/g, ''));
  expect(messages).toMatchInlineSnapshot(`
    [
      "Bản sao lưu dùng cấu trúc dữ liệu phiên bản 2 mới hơn. Hãy cập nhật ứng dụng hoặc chọn bản tương thích.",
      "Kho hiện tại dùng cấu trúc dữ liệu phiên bản 2 chưa được hỗ trợ. Ứng dụng đã khóa ghi để bảo vệ dữ liệu. Hãy cập nhật ứng dụng hoặc dùng chế độ cứu hộ với bản sao lưu tương thích.",
      "Kho hiện tại dùng cấu trúc dữ liệu chưa được hỗ trợ. Ứng dụng đã khóa ghi để bảo vệ dữ liệu. Hãy cập nhật ứng dụng hoặc dùng chế độ cứu hộ với bản sao lưu tương thích.",
      "Cần ít nhất 1,0 KiB, hiện còn 512 B. Hãy giải phóng dung lượng rồi thử lại.",
      "Thiết bị không đủ dung lượng trống. Hãy giải phóng dung lượng rồi thử lại.",
      "Kho dữ liệu đang bị khóa ở chế độ Cứu hộ. Hãy chọn bản sao lưu đã xác minh hoặc tệp ZIP sao lưu toàn kho để khôi phục.",
      "Không thể hoàn nguyên kho dữ liệu. Ứng dụng đã khóa ghi và chuyển sang chế độ Cứu hộ. Hãy giữ nguyên thư mục cứu hộ và liên hệ hỗ trợ.",
      "Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.",
      "Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.",
      "Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.",
      "Không mở được hộp thoại chọn tệp. Hãy mở lại ứng dụng rồi chọn tệp một lần nữa.",
      "Không truy cập được tệp. Hãy chọn lại tệp gốc trên máy và kiểm tra quyền đọc.",
    ]
  `);
});

// Gom các mã kiểm tra chi tiết của Rust theo cùng câu hướng dẫn để ảnh chụp dễ rà soát.
const gmhsCodes = {
  'invalid GMHS archive': `
    archive_comment archive_role_set archive_size asset_coverage builtin_pin corrupt_entry
    decompression_bomb directory_entry document_text document_utf8 duplicate_member empty_member
    encrypted_entry entry_count invalid_member_name invalid_zip invalid_zip_entry manifest_coverage
    manifest_digest_mismatch manifest_member_mismatch non_regular_member not_regular_file
    size_mismatch stored_size_mismatch svg_dimensions_mismatch symlink_archive symlink_entry
    unsupported_compression unsupported_member_role zip_slip
  `,
  'invalid JSON in GMHS archive': `
    depth_limit duplicate_key invalid_unicode node_limit non_integer_number number report_serialize
    root_not_object syntax utf8 utf8_bom
  `,
  'invalid GMHS payload': `
    active_markup asset_digest_metadata_conflict asset_path binding_coverage binding_disagreement
    builtin_count case_digest case_item_missing case_step_count content_digest correct_option_count
    dangling_binding dangling_case_item dangling_fallback duplicate_asset duplicate_binding
    duplicate_case_membership duplicate_lesson duplicate_lesson_order duplicate_member_claim
    duplicate_module duplicate_module_order_or_code duplicate_question duplicate_revision_entry
    fallback_overrides_explicit file_role_claim_coverage media_fingerprint_mismatch
    missing_asset_file_claim missing_revision_entry negative_epoch_ms option_count question_coverage
    question_taxonomy source_record_digest subsidiary_digest_claim sync_exported_at
    taxonomy_disagreement unknown_case_question unknown_lesson_module unknown_revision_entry
    unsafe_control_chars unsafe_member_claim unsupported_file_claim unsupported_section unused_asset
  `,
};

const inputs = {
  gmhs: [
    ...Object.entries(gmhsCodes).flatMap(([prefix, codes]) => codes.trim().split(/\s+/).map(code => prefix + ': ' + code)),
    'invalid SVG asset in GMHS archive: invalid_document', 'GMHS package is already installed',
    'GMHS catalog edition conflict: source_exists', 'GMHS catalog edition downgrade: latest 2, candidate 1',
    'plugin invoke failed: Lỗi sao chép ZIP qua SAF: Tệp ZIP vượt quá giới hạn tối đa 24 MiB',
    'plugin invoke failed: Không nhận được URI tệp ZIP từ hệ thống', 'Không mở được hộp thoại',
    'Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x0001)', 'join pick_zip_open_dialog failed: internal',
    'cannot inspect file private/path', 'io error: permission denied', 'database error: internal',
    'storage error: internal', 'exam_active', 'storage_busy', 'unknown: private/path',
  ],
  pdf: [
    'invalid PDF file: missing %PDF- header', 'invalid PDF header', 'missing %PDF- header',
    'pdf engine error: failed to bind PDFium library: private/path', 'pdf engine error: PDFium worker closed',
    'pdf engine error: PDF file not found: private/path', 'pdf engine error: PDFium render failed: password',
    'invalid input: book_id is already registered in library', 'cannot inspect file private/path',
    'resolve path failed: private/path', 'Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x0001)',
    'Đã chọn quá nhiều tệp cùng lúc',
    'target must be a regular non-symlink file', 'UNC paths are not permitted', 'empty or invalid file path',
    'parent path traversal (..) is not permitted', 'symlinked parent directory is not permitted',
    'Android path must reside inside private/path', 'plugin invoke failed: Lỗi sao chép PDF qua SAF: unknown',
    'Hãy tải tệp PDF về máy, rồi chọn Bộ nhớ trong → Tải xuống trong trình chọn tệp Android.',
    'database error: internal', 'storage error: internal', 'io error: permission denied',
    'book_pdf_missing', 'book_pdf_mismatch', 'stale_store_generation', 'unknown: private/path',
  ],
  builtin: ['builtin_installed', 'builtin_conflict', 'builtin_unavailable', 'builtin_invalid', 'unknown: private/path'],
};

it('ánh xạ từng lỗi nhập GMHS, PDF và gói đi kèm sang tiếng Việt kèm hành động', () => {
  const groups = new Map<string, string[]>();
  for (const kind of ['gmhs', 'pdf', 'builtin'] as const) {
    for (const input of inputs[kind]) {
      const message = formatImportErrorVi(new Error(input), kind);
      checkMessage(message);
      const codes = groups.get(message) ?? [];
      codes.push(input);
      groups.set(message, codes);
    }
  }
  expect(Object.fromEntries(groups)).toMatchInlineSnapshot(`
    {
      "Bộ câu hỏi đã có trên máy. Hãy mở Bàn học để sử dụng.": [
        "GMHS package is already installed",
        "builtin_installed",
      ],
      "Cách nén của tệp ZIP chưa được hỗ trợ. Hãy chọn gói GMHS gốc.": [
        "invalid GMHS archive: unsupported_compression",
      ],
      "Cấu trúc gói GMHS không hợp lệ. Hãy chọn tệp ZIP gốc, chưa giải nén hoặc chỉnh sửa.": [
        "invalid GMHS archive: archive_comment",
        "invalid GMHS archive: archive_role_set",
        "invalid GMHS archive: asset_coverage",
        "invalid GMHS archive: builtin_pin",
        "invalid GMHS archive: decompression_bomb",
        "invalid GMHS archive: directory_entry",
        "invalid GMHS archive: document_text",
        "invalid GMHS archive: document_utf8",
        "invalid GMHS archive: duplicate_member",
        "invalid GMHS archive: empty_member",
        "invalid GMHS archive: entry_count",
        "invalid GMHS archive: invalid_member_name",
        "invalid GMHS archive: manifest_coverage",
        "invalid GMHS archive: manifest_digest_mismatch",
        "invalid GMHS archive: manifest_member_mismatch",
        "invalid GMHS archive: non_regular_member",
        "invalid GMHS archive: not_regular_file",
        "invalid GMHS archive: size_mismatch",
        "invalid GMHS archive: stored_size_mismatch",
        "invalid GMHS archive: svg_dimensions_mismatch",
        "invalid GMHS archive: symlink_archive",
        "invalid GMHS archive: symlink_entry",
        "invalid GMHS archive: unsupported_member_role",
        "invalid GMHS archive: zip_slip",
      ],
      "Gói GMHS cũ hơn bộ câu hỏi trên máy. Hãy chọn phiên bản mới hơn.": [
        "GMHS catalog edition downgrade: latest 2, candidate 1",
      ],
      "Gói ZIP có tệp được mã hóa. Hãy chọn gói GMHS không đặt mật khẩu.": [
        "invalid GMHS archive: encrypted_entry",
      ],
      "Gói đi kèm không có hoặc không hợp lệ. Hãy chọn tệp ZIP của bộ câu hỏi GMHS.": [
        "builtin_unavailable",
        "builtin_invalid",
      ],
      "Hình minh họa trong gói GMHS không hợp lệ. Hãy chọn bản đầy đủ của bộ câu hỏi.": [
        "invalid SVG asset in GMHS archive: invalid_document",
      ],
      "Kho dữ liệu vừa chuyển sang thế hệ mới sau khi khôi phục. Hãy mở lại sách hoặc tải lại danh sách.": [
        "stale_store_generation",
      ],
      "Kho dữ liệu đang bận hoặc có tệp đang bị khóa. Hãy đóng tệp đang mở rồi thử lại.": [
        "storage_busy",
      ],
      "Kho đã có bộ câu hỏi khác cùng phiên bản. Hãy kiểm tra nguồn và chọn đúng gói cập nhật.": [
        "GMHS catalog edition conflict: source_exists",
      ],
      "Kho đã có phiên bản khác. Hãy dùng bộ câu hỏi hiện có hoặc chọn đúng gói cập nhật.": [
        "builtin_conflict",
      ],
      "Không ghi được dữ liệu vào kho. Hãy kiểm tra dung lượng trống và quyền ghi rồi thử lại.": [
        "database error: internal",
        "storage error: internal",
        "database error: internal",
        "storage error: internal",
      ],
      "Không khởi động được trình đọc PDF. Hãy mở lại ứng dụng rồi thử lại.": [
        "pdf engine error: failed to bind PDFium library: private/path",
        "pdf engine error: PDFium worker closed",
      ],
      "Không mở được hộp thoại chọn tệp. Hãy mở lại ứng dụng rồi chọn tệp một lần nữa.": [
        "Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x0001)",
      ],
      "Không mở được hộp thoại chọn tệp. Hãy thử lại hoặc nhập đường dẫn đến tệp ZIP.": [
        "Không mở được hộp thoại",
        "Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x0001)",
        "join pick_zip_open_dialog failed: internal",
      ],
      "Không nhập được bộ câu hỏi. Hãy kiểm tra tệp ZIP của gói GMHS rồi thử lại.": [
        "unknown: private/path",
      ],
      "Không nhập được sách. Hãy kiểm tra tệp PDF hoặc chọn tệp khác.": [
        "invalid input: book_id is already registered in library",
        "unknown: private/path",
      ],
      "Không nạp được gói đi kèm. Hãy nhấn “Làm mới” để kiểm tra lại.": [
        "unknown: private/path",
      ],
      "Không thể mở tệp PDF. Hãy kiểm tra xem tệp có bị hỏng hoặc cần mật khẩu rồi chọn lại.": [
        "pdf engine error: PDFium render failed: password",
      ],
      "Không truy cập được tệp. Hãy chọn lại tệp gốc trên máy và kiểm tra quyền đọc.": [
        "cannot inspect file private/path",
        "io error: permission denied",
        "pdf engine error: PDF file not found: private/path",
        "cannot inspect file private/path",
        "resolve path failed: private/path",
        "target must be a regular non-symlink file",
        "UNC paths are not permitted",
        "empty or invalid file path",
        "parent path traversal (..) is not permitted",
        "symlinked parent directory is not permitted",
        "Android path must reside inside private/path",
        "io error: permission denied",
      ],
      "Không tìm thấy tệp PDF gốc của sách trên thiết bị. Hãy kiểm tra lại hoặc nhập lại tệp PDF.": [
        "book_pdf_missing",
      ],
      "Không đọc được tệp đã chọn. Hãy lưu tệp vào bộ nhớ trong và chọn lại từ mục Tải xuống.": [
        "plugin invoke failed: Không nhận được URI tệp ZIP từ hệ thống",
        "plugin invoke failed: Lỗi sao chép PDF qua SAF: unknown",
        "Hãy tải tệp PDF về máy, rồi chọn Bộ nhớ trong → Tải xuống trong trình chọn tệp Android.",
      ],
      "Kích thước gói ZIP không hợp lệ. Hãy kiểm tra lại tệp hoặc chọn gói khác.": [
        "invalid GMHS archive: archive_size",
      ],
      "Nội dung bộ câu hỏi GMHS không hợp lệ. Hãy tải lại bộ câu hỏi từ nguồn cung cấp.": [
        "invalid JSON in GMHS archive: depth_limit",
        "invalid JSON in GMHS archive: duplicate_key",
        "invalid JSON in GMHS archive: invalid_unicode",
        "invalid JSON in GMHS archive: node_limit",
        "invalid JSON in GMHS archive: non_integer_number",
        "invalid JSON in GMHS archive: number",
        "invalid JSON in GMHS archive: report_serialize",
        "invalid JSON in GMHS archive: root_not_object",
        "invalid JSON in GMHS archive: syntax",
        "invalid JSON in GMHS archive: utf8",
        "invalid JSON in GMHS archive: utf8_bom",
        "invalid GMHS payload: active_markup",
        "invalid GMHS payload: asset_digest_metadata_conflict",
        "invalid GMHS payload: asset_path",
        "invalid GMHS payload: binding_coverage",
        "invalid GMHS payload: binding_disagreement",
        "invalid GMHS payload: builtin_count",
        "invalid GMHS payload: case_digest",
        "invalid GMHS payload: case_item_missing",
        "invalid GMHS payload: case_step_count",
        "invalid GMHS payload: content_digest",
        "invalid GMHS payload: correct_option_count",
        "invalid GMHS payload: dangling_binding",
        "invalid GMHS payload: dangling_case_item",
        "invalid GMHS payload: dangling_fallback",
        "invalid GMHS payload: duplicate_asset",
        "invalid GMHS payload: duplicate_binding",
        "invalid GMHS payload: duplicate_case_membership",
        "invalid GMHS payload: duplicate_lesson",
        "invalid GMHS payload: duplicate_lesson_order",
        "invalid GMHS payload: duplicate_member_claim",
        "invalid GMHS payload: duplicate_module",
        "invalid GMHS payload: duplicate_module_order_or_code",
        "invalid GMHS payload: duplicate_question",
        "invalid GMHS payload: duplicate_revision_entry",
        "invalid GMHS payload: fallback_overrides_explicit",
        "invalid GMHS payload: file_role_claim_coverage",
        "invalid GMHS payload: media_fingerprint_mismatch",
        "invalid GMHS payload: missing_asset_file_claim",
        "invalid GMHS payload: missing_revision_entry",
        "invalid GMHS payload: negative_epoch_ms",
        "invalid GMHS payload: option_count",
        "invalid GMHS payload: question_coverage",
        "invalid GMHS payload: question_taxonomy",
        "invalid GMHS payload: source_record_digest",
        "invalid GMHS payload: subsidiary_digest_claim",
        "invalid GMHS payload: sync_exported_at",
        "invalid GMHS payload: taxonomy_disagreement",
        "invalid GMHS payload: unknown_case_question",
        "invalid GMHS payload: unknown_lesson_module",
        "invalid GMHS payload: unknown_revision_entry",
        "invalid GMHS payload: unsafe_control_chars",
        "invalid GMHS payload: unsafe_member_claim",
        "invalid GMHS payload: unsupported_file_claim",
        "invalid GMHS payload: unsupported_section",
        "invalid GMHS payload: unused_asset",
      ],
      "Nội dung tệp PDF không khớp với sách trong kho. Hãy chọn đúng bản PDF gốc rồi nhập lại.": [
        "book_pdf_mismatch",
      ],
      "Tệp ZIP không hợp lệ hoặc đã bị hỏng. Hãy tải lại gói GMHS hoặc chọn tệp ZIP khác.": [
        "invalid GMHS archive: corrupt_entry",
        "invalid GMHS archive: invalid_zip",
        "invalid GMHS archive: invalid_zip_entry",
      ],
      "Tệp không đúng định dạng PDF hoặc đã bị hỏng. Hãy tải lại hoặc chọn tệp PDF khác.": [
        "invalid PDF file: missing %PDF- header",
        "invalid PDF header",
        "missing %PDF- header",
      ],
      "Tệp vượt quá giới hạn dung lượng. Hãy chọn tệp nhỏ hơn.": [
        "plugin invoke failed: Lỗi sao chép ZIP qua SAF: Tệp ZIP vượt quá giới hạn tối đa 24 MiB",
      ],
      "Đang có bài thi chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ rồi thử lại.": [
        "exam_active",
      ],
      "Đã chọn quá nhiều tệp cùng lúc. Hãy chọn ít tệp hơn mỗi lượt.": [
        "Đã chọn quá nhiều tệp cùng lúc",
      ],
    }
  `);
});

it('formatBytesVi xuất chuẩn IEC vi-VN (B/KiB/MiB/GiB) với dấu phẩy thập phân', () => {
  expect(formatBytesVi(0)).toBe('0 B');
  expect(formatBytesVi(-10)).toBe('0 B');
  expect(formatBytesVi(Number.NaN)).toBe('0 B');
  expect(formatBytesVi(512)).toBe('512 B');
  expect(formatBytesVi(1000)).toBe('1.000 B');
  expect(formatBytesVi(1024)).toBe('1,0 KiB');
  expect(formatBytesVi(646_656)).toBe('631,5 KiB');
  expect(formatBytesVi(1024 * 1024)).toBe('1,0 MiB');
  expect(formatBytesVi(1_572_864)).toBe('1,5 MiB');
  expect(formatBytesVi(1024 ** 3)).toBe('1,00 GiB');
  expect(formatBytesVi(1.25 * 1024 ** 3)).toBe('1,25 GiB');
});

it('formatRestoreErrorVi giữ thông báo tiếng Việt hợp lệ trong danh sách cho phép (dương) và chặn lỗi thô/tiếng Anh/đường dẫn/JSON/token (âm)', () => {
  const validVietnamese = [
    'Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.',
    'Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại.',
    'Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.',
    'Phiên tải lên đã hết hạn. Hãy tải lại sách.',
    'Không thể nạp ảnh trang 3',
    'Không thể nạp mảnh trang 3 (0_1)',
    'Thông tin niêm phong không hợp lệ.',
    'Chưa kiểm tra được hàng đợi đồng bộ. Hãy thử lại.',
    'Trạng thái đồng bộ đã thay đổi. Hãy kiểm tra và xác nhận lại.',
  ];
  for (const msg of validVietnamese) {
    expect(formatRestoreErrorVi(msg)).toBe(msg);
  }

  const rawTechnical = [
    'http_401',
    'auth_required',
    'oauth_not_configured',
    'Google sign-in was cancelled',
    'sync is paused after backup restore until confirmed by user',
    'Google OAuth failed: invalid_grant',
    'HTTP request failed (status=503): Service Unavailable',
    'SQLITE_BUSY: database is locked',
    'TypeError: Failed to fetch',
    'plugin invoke failed: internal detail',
    'Lỗi mở C:\\Users\\me\\secret.sqlite',
    'Lỗi đọc /var/data/private/file.pdf',
    'Lỗi đọc D:/Users/BácSĩ/secret.db',
    'Lỗi đồng bộ: snake_case_code',
    'Lỗi phản hồi: {"error":{"code":403,"message":"Daily Limit Exceeded"}}',
    'Lỗi xác thực: 1//0gRefreshTokenSecretValue',
    'Lỗi máy chủ: 500 Internal Server Error',
    'unknown: private/path',
    '',
  ];
  for (const raw of rawTechnical) {
    const out = formatRestoreErrorVi(raw);
    checkMessage(out);
    expect(out).not.toContain('http_401');
    expect(out).not.toContain('SQLITE_BUSY');
    expect(out).not.toContain('secret.sqlite');
    expect(out).not.toContain('secret.db');
    expect(out).not.toContain('private/path');
    expect(out).not.toContain('snake_case_code');
    expect(out).not.toContain('Daily Limit Exceeded');
    expect(out).not.toContain('1//0gRefreshToken');
    expect(out).not.toContain('Internal Server Error');
  }
});

it('formatRestoreErrorVi bóc vỏ SyncError/BridgeError/plugin invoke thật, giữ thông báo tiếng Việt OSCE và mã OAuth/SAF đúng ngữ cảnh', () => {
  // 1) Chuỗi SyncError::InvalidEnvelope thật từ crates/ash-sync/src/drive.rs bọc thông báo tiếng Việt OSCE & Sổ tay
  const osceRealIpc: [string, string][] = [
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.',
      'OSCE & Sổ tay: Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.',
    ],
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại.',
      'OSCE & Sổ tay: Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại.',
    ],
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: Có học liệu mới trong lúc tải lại, hãy đồng bộ trước.',
      'OSCE & Sổ tay: Có học liệu mới trong lúc tải lại, hãy đồng bộ trước.',
    ],
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: Vượt dung lượng đồng bộ',
      'OSCE & Sổ tay: Vượt dung lượng đồng bộ',
    ],
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: Sai SHA-256',
      'OSCE & Sổ tay: Sai SHA-256',
    ],
  ];
  for (const [raw, expected] of osceRealIpc) {
    expect(formatRestoreErrorVi(raw)).toBe(expected);
  }

  // 2) Chuỗi SyncError::DriveError và SyncError::HttpError thật bọc tiếng Việt an toàn từ drive.rs
  const driveVietnameseRealIpc: [string, string][] = [
    [
      'Google Drive API error: Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.',
      'Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.',
    ],
    [
      'Google Drive API error: Địa chỉ phiên tải lên không hợp lệ.',
      'Địa chỉ phiên tải lên không hợp lệ.',
    ],
    [
      'Google Drive API error: Kích thước tệp trên Drive không khớp.',
      'Kích thước tệp trên Drive không khớp.',
    ],
    [
      'Google Drive API error: Drive trả về phạm vi dữ liệu không hợp lệ.',
      'Drive trả về phạm vi dữ liệu không hợp lệ.',
    ],
    [
      'HTTP request failed (status=404): Phiên tải lên đã hết hạn. Hãy tải lại sách.',
      'Phiên tải lên đã hết hạn. Hãy tải lại sách.',
    ],
    [
      'HTTP request failed (status=410): Drive không xác nhận tải lên.',
      'Drive không xác nhận tải lên.',
    ],
    [
      'plugin invoke failed: [ORIGIN_UNAVAILABLE] - Cửa sổ đăng nhập Google đã đóng. Vui lòng thử lại.',
      'Cửa sổ đăng nhập Google đã đóng. Vui lòng thử lại.',
    ],
    [
      'plugin invoke failed: [ORIGIN_UNAVAILABLE] - Cửa sổ chọn tệp đã đóng. Vui lòng thử lại.',
      'Cửa sổ chọn tệp đã đóng. Vui lòng thử lại.',
    ],
    [
      'plugin invoke failed: Chưa thể giải niêm phong.',
      'Chưa thể giải niêm phong.',
    ],
  ];
  for (const [raw, expected] of driveVietnameseRealIpc) {
    expect(formatRestoreErrorVi(raw)).toBe(expected);
  }

  // 3) Chuỗi BridgeError/SyncError thật cho mã OAuth & SAF giữ đúng ngữ cảnh (không rơi về thông báo tệp chung)
  const genericFallback = 'Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.';
  const contextualCases: [string, string][] = [
    [
      'plugin invoke failed: OAUTH_CANCELLED',
      'Đã hủy đăng nhập Google Drive. Hãy bấm đăng nhập lại nếu muốn tiếp tục.',
    ],
    [
      'plugin invoke failed: AUTH_REQUIRED',
      'Phiên đăng nhập Google Drive đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại rồi thử lại.',
    ],
    [
      'plugin invoke failed: OAUTH_FAILED: Không thể đăng nhập Google.',
      'Không thể đăng nhập Google Drive lúc này. Hãy kiểm tra kết nối mạng và đăng nhập lại.',
    ],
    [
      'Google OAuth failed: plugin invoke failed: Lỗi niêm phong AndroidKeyStore: java.security.KeyStoreException',
      'Không thể đăng nhập Google Drive lúc này. Hãy kiểm tra kết nối mạng và đăng nhập lại.',
    ],
    [
      'Google OAuth failed: token exchange HTTP 400: {"error":"invalid_grant"}',
      'Phiên đăng nhập Google Drive đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại rồi thử lại.',
    ],
    [
      'HTTP request failed (status=401): Unauthorized',
      'Phiên đăng nhập Google Drive đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại rồi thử lại.',
    ],
    [
      'Google Drive API error: plugin invoke failed: HTTP_ERROR: java.net.UnknownHostException: Unable to resolve host "www.googleapis.com"',
      'Không thể kết nối hoặc đồng bộ với Google Drive lúc này. Hãy kiểm tra kết nối mạng rồi thử lại.',
    ],
    [
      'Google Drive API error: WinHTTP WinHttpSendRequest failed with Win32 error 12007',
      'Không thể kết nối hoặc đồng bộ với Google Drive lúc này. Hãy kiểm tra kết nối mạng rồi thử lại.',
    ],
    [
      'plugin invoke failed: [ORIGIN_UNAVAILABLE] - the webview that originated the call is no longer available',
      'Cửa sổ thao tác đã đóng trước khi hoàn tất. Hãy mở lại và thử lại.',
    ],
    [
      'plugin invoke failed: Hãy tải tệp ZIP về máy, rồi chọn Bộ nhớ trong → Tải xuống trong trình chọn tệp Android.',
      'Không đọc được tệp đã chọn. Hãy lưu tệp vào bộ nhớ trong và chọn lại từ mục Tải xuống.',
    ],
    [
      'plugin invoke failed: Không nhận được URI tệp ZIP từ hệ thống',
      'Không đọc được tệp đã chọn. Hãy lưu tệp vào bộ nhớ trong và chọn lại từ mục Tải xuống.',
    ],
    [
      'plugin invoke failed: Lỗi sao chép ZIP qua SAF: Tệp ZIP vượt quá giới hạn tối đa 24 MiB',
      'Tệp vượt quá giới hạn dung lượng. Hãy chọn tệp nhỏ hơn.',
    ],
    [
      'plugin invoke failed: Lỗi ghi tệp ZIP qua SAF: java.io.IOException: open failed: EACCES',
      'Không ghi được tệp ra vị trí đã chọn. Hãy chọn lại thư mục lưu trên máy và kiểm tra dung lượng trống.',
    ],
    [
      'plugin invoke failed: Lỗi tiếp nhận ZIP sao lưu qua SAF: java.io.IOException: ENOSPC',
      'Thiết bị không đủ dung lượng trống. Hãy giải phóng dung lượng rồi thử lại.',
    ],
    [
      'Google Drive API error: stale_store_generation',
      'Kho dữ liệu vừa chuyển sang thế hệ mới sau khi khôi phục. Hãy mở lại sách hoặc tải lại danh sách.',
    ],
    [
      'sync digest mismatch for books/Miller.pdf',
      'Nội dung tệp đồng bộ không khớp mã kiểm tra toàn vẹn. Hãy kiểm tra mạng và thử tải lại.',
    ],
    [
      'forbidden sync content rejected: blobs/secret.bin',
      'Gói đồng bộ chứa nội dung không hợp lệ hoặc không được hỗ trợ. Hãy kiểm tra lại gói rồi thử lại.',
    ],
    [
      'missing required flashcard blob: deadbeef',
      'Gói đồng bộ thiếu tệp dữ liệu cần thiết. Hãy đồng bộ lại từ thiết bị gốc rồi thử lại.',
    ],
    [
      'unsafe sync URL rejected: https://evil.example/steal',
      'Địa chỉ máy chủ đồng bộ không hợp lệ. Hãy cập nhật ứng dụng rồi thử lại.',
    ],
    [
      'Android bridge unavailable on this platform',
      'Tính năng này chưa được hỗ trợ trên thiết bị hiện tại. Hãy thử lại trên nền tảng được hỗ trợ.',
    ],
  ];
  for (const [raw, expected] of contextualCases) {
    const out = formatRestoreErrorVi(raw);
    expect(out, `Sai phân loại cho: ${raw}`).toBe(expected);
    expect(out).not.toBe(genericFallback);
    checkMessage(out);
  }
});

it('formatRestoreErrorVi chặn tiền tố kỹ thuật, URI content://, Bearer token, os error và java.* ở giữa câu tiếng Việt', () => {
  const midSentenceLeaks: [string, RegExp][] = [
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: io error: Permission denied (os error 5)',
      /io error|os error|Permission denied/i,
    ],
    [
      'invalid sync envelope or archive: OSCE & Sổ tay: database error: sqlite error: database is locked',
      /database error|sqlite/i,
    ],
    [
      'Không thể đồng bộ: plugin invoke failed: internal detail',
      /plugin invoke failed|internal detail/i,
    ],
    [
      'Không thể tải sách: Google Drive API error: quotaExceeded',
      /Google Drive API error|quotaExceeded/i,
    ],
    [
      'Tệp chọn từ content://com.android.providers.downloads/document/42 bị từ chối',
      /content:\/\/|providers\.downloads/i,
    ],
    [
      'Tệp chọn từ content://downloads bị từ chối',
      /content:\/\//i,
    ],
    [
      'Lỗi tải lên với mã Bearer secret-token-123',
      /Bearer|secret-token/i,
    ],
    [
      'Lỗi xác thực phiên: Authorization: Bearer ya29.a0AfSecretTokenValue',
      /Bearer|ya29\.|Authorization/i,
    ],
    [
      'Không lưu được thay đổi trên thiết bị (os error 13)',
      /os error/i,
    ],
    [
      'Không mở được sổ tay: java.io.FileNotFoundException: missing',
      /java\.|FileNotFoundException/i,
    ],
    [
      'Thao tác thất bại với java.lang.SecurityException khi đọc tệp',
      /java\.|SecurityException/i,
    ],
    [
      'Lưu đồng bộ gặp invalid sync envelope or archive: bad header',
      /invalid sync|bad header/i,
    ],
    [
      'Đồng bộ sổ tay gặp lỗi io error: permission denied',
      /io error|permission denied/i,
    ],
  ];

  for (const [raw, forbidden] of midSentenceLeaks) {
    const out = formatRestoreErrorVi(raw);
    expect(out, `Không được trả nguyên chuỗi rò: ${raw}`).not.toBe(raw);
    expect(out, `Còn rò chi tiết kỹ thuật trong: ${out}`).not.toMatch(forbidden);
    checkMessage(out);
  }
});

it('thuộc tính danh sách cho phép: chuỗi lạ bất kỳ (đường dẫn, token, JSON, tiếng Anh, ghép câu hợp lệ) không bao giờ lọt vào đầu ra và hàm bất biến khi gọi lại', () => {
  const canaries = [
    'CANARY_STRANGE_9F8E7D',
    'C:\\Users\\BacSi\\AppData\\ash.db',
    'D:/Dev/secret-folder/token.json',
    '/data/user/0/app.anesthesiastudyhub.rs/files/ash_data/db.sqlite',
    'content://com.android.providers.downloads/document/999',
    'Bearer ya29.a0AfSecretTokenXYZ',
    '1//0gRefreshTokenLeak999',
    '{"error":{"code":403,"message":"Forbidden secret"}}',
    '500 Internal Server Error',
    'Connection reset by peer',
    'java.io.IOException: ENOSPC',
    '(os error 5)',
    'Thông báo lạ không thuộc danh sách cho phép 7741',
  ];

  const wrappers = [
    (s: string) => s,
    (s: string) => `Lỗi thao tác: ${s}`,
    (s: string) => `Google Drive API error: ${s}`,
    (s: string) => `Google OAuth failed: ${s}`,
    (s: string) => `HTTP request failed (status=503): ${s}`,
    (s: string) => `invalid sync envelope or archive: ${s}`,
    (s: string) => `invalid sync envelope or archive: OSCE & Sổ tay: ${s}`,
    (s: string) => `plugin invoke failed: ${s}`,
    (s: string) => `OSCE & Sổ tay: Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại. ${s}`,
    (s: string) => `Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại. (${s})`,
    (s: string) => `Không thể nạp ảnh trang 3 ${s}`,
    (s: string) => `Không thể nạp mảnh trang 3 (${s})`,
    (s: string) => `unsupported_schema_version:${s}`,
    (s: string) => `insufficient_disk_space:${s}:512`,
  ];

  for (const canary of canaries) {
    for (const wrap of wrappers) {
      const input = wrap(canary);
      for (const opts of [undefined, { startupContext: true }] as const) {
        const out = formatRestoreErrorVi(input, opts);
        expect(out, `Chuỗi lạ lọt ra từ "${input}": "${out}"`).not.toContain(canary);
        checkMessage(out.replace(/\d+(?:[.,]\d+)? (?:[KMG]i?B|B)/g, ''));
        // Gọi lại lần 2 phải bất biến (idempotent)
        expect(formatRestoreErrorVi(out, opts)).toBe(out);
      }
    }
  }
});

it('sanitizeBookLabel kiểm chặt ký tự tên sách và RESTORE_CLEANUP_WARNING_VI là câu tiếng Việt cố định', () => {
  expect(sanitizeBookLabel("Miller's Anesthesia (9th ed.)")).toBe("Miller's Anesthesia (9th ed.)");
  expect(sanitizeBookLabel('Gây mê Hồi sức — Tập 1.pdf')).toBe('Gây mê Hồi sức — Tập 1.pdf');
  expect(sanitizeBookLabel('Upload_Two.pdf')).toBe('Upload_Two.pdf');

  const unsafeLabels = [
    'C:\\Users\\dr\\secret.pdf',
    '/data/user/0/secret.pdf',
    '../escape.pdf',
    'content://downloads/1',
    '{"token":"ya29.abc"}',
    'Bearer=secret',
    'Sách\u0000lỗi',
    '   ',
    'A'.repeat(121),
  ];
  for (const bad of unsafeLabels) {
    expect(sanitizeBookLabel(bad)).toBe('tệp sách');
  }
  expect(RESTORE_CLEANUP_WARNING_VI).not.toMatch(/[:/\\{}]|os error|java\./i);
});

it('formatAndroidSafInterruptedNotice trả câu tiếng Việt rõ ràng cho đủ 8 loại SAF/ảnh thẻ và null với giá trị lạ', () => {
  expect(formatAndroidSafInterruptedNotice('backup_restore')).toBe(
    'Chưa khôi phục gì. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
  );
  expect(formatAndroidSafInterruptedNotice('pdf_import')).toContain('Chưa nhập sách PDF nào');
  expect(formatAndroidSafInterruptedNotice('qbank_import')).toContain('Chưa nhập bộ câu hỏi nào');
  expect(formatAndroidSafInterruptedNotice('sync_import')).toContain('Chưa nhập gói đồng bộ nào');
  expect(formatAndroidSafInterruptedNotice('backup_export')).toContain('Tệp vừa tạo có thể trống và chưa phải bản sao lưu');
  expect(formatAndroidSafInterruptedNotice('sync_export')).toContain('Tệp vừa tạo có thể trống và chưa phải gói đồng bộ');
  expect(formatAndroidSafInterruptedNotice('flashcard_image_pick')).toContain('thẻ đang soạn chưa lưu đã bị đóng');
  expect(formatAndroidSafInterruptedNotice('flashcard_image_pick')).toContain('chọn lại ảnh');
  expect(formatAndroidSafInterruptedNotice('flashcard_image_capture')).toContain('thẻ đang soạn chưa lưu đã bị đóng');
  expect(formatAndroidSafInterruptedNotice('flashcard_image_capture')).toContain('chụp lại ảnh');
  for (const kind of [
    'backup_restore',
    'pdf_import',
    'qbank_import',
    'sync_import',
    'backup_export',
    'sync_export',
    'flashcard_image_pick',
    'flashcard_image_capture',
  ]) {
    const msg = formatAndroidSafInterruptedNotice(kind)!;
    expect(msg).not.toMatch(/[:/\\{}]|content:\/\/|\.zip|\.pdf|\.jpg|\.png/i);
  }
  expect(formatAndroidSafInterruptedNotice(null)).toBeNull();
  expect(formatAndroidSafInterruptedNotice(undefined)).toBeNull();
  expect(formatAndroidSafInterruptedNotice('')).toBeNull();
  expect(formatAndroidSafInterruptedNotice('unknown')).toBeNull();
  expect(formatAndroidSafInterruptedNotice('toString')).toBeNull();
});

it('formatActionErrorVi nêu đúng nguyên nhân hoặc đúng thao tác hỏng, không lộ chuỗi kỹ thuật (#339)', () => {
  const fallback = 'Chưa lưu được thẻ. Hãy thử lại.';
  const cases: [string, string][] = [
    ['database error: sqlite error: database is locked', 'Kho dữ liệu đang bận. Hãy thử lại sau giây lát.'],
    ['SRS error: database error: sqlite error: database is locked', 'Kho dữ liệu đang bận. Hãy thử lại sau giây lát.'],
    ['database error: sqlite error: database or disk is full', 'Thiết bị không đủ dung lượng trống. Hãy giải phóng dung lượng rồi thử lại.'],
    ['no active questions matched the selected filters', 'Không có câu hỏi phù hợp. Hãy đổi nhóm hoặc đặt lại bộ lọc.'],
    ['study session is not active: 3f2a', 'Phiên học này không còn mở. Hãy quay lại Bàn học và chọn phiên khác.'],
    ['flashcard deck still contains active flashcards', 'Bộ thẻ vẫn còn thẻ. Hãy chuyển hoặc xóa các thẻ đó trước khi xóa bộ.'],
    ['invalid flashcard input: deck name must be between 1 and 120 characters', 'Tên bộ thẻ cần từ 1 đến 120 ký tự.'],
    ['invalid cloze template: unclosed cloze marker', 'Phần điền khuyết chưa hợp lệ. Hãy kiểm tra lại các chỗ trống trong thẻ.'],
    ['invalid flashcard image: truncated JPEG marker', 'Không đọc được ảnh. Hãy chọn tệp PNG, JPEG hoặc WebP khác.'],
    ['exam_active', 'Đang có bài thi chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ rồi thử lại.'],
    // Câu do ứng dụng viết thì giữ nguyên, kể cả khi có vỏ kỹ thuật.
    ['Hãy lật lại thẻ trước khi chấm.', 'Hãy lật lại thẻ trước khi chấm.'],
    ['invalid flashcard input: Hãy mở trạm OSCE.', 'Hãy mở trạm OSCE.'],
    ['invalid study session input: Hãy kết thúc phiên đang mở.', 'Hãy kết thúc phiên đang mở.'],
    ['invalid cloze template: cloze_template must be between 1 and 8000 characters', 'Nội dung điền khuyết cần từ 1 đến 8.000 ký tự.'],
    ['plugin invoke failed: Thiết bị không có ứng dụng camera khả dụng.', 'Thiết bị không có ứng dụng camera khả dụng.'],
    // Đọc kho lỗi mà không rõ nguyên nhân thì không đoán là hết chỗ hay thiếu quyền ghi.
    ['database error: sqlite error: no such table: flashcards', fallback],
    ['io error: C:\\Users\\bacsi\\data\\ash.sqlite3', fallback],
    ['Lỗi đọc D:/Users/BácSĩ/secret.db', fallback],
    ['TypeError: undefined is not a function', fallback],
    ['', fallback],
  ];
  for (const [raw, expected] of cases) {
    expect(formatActionErrorVi(raw, fallback), raw).toBe(expected);
    expect(formatActionErrorVi(new Error(raw), fallback), raw).toBe(expected);
  }
});

it('câu tiếng Việt Rust trả về khi học đều được giữ nguyên (#339)', async () => {
  const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
  const { readFileSync } = (await loadBuiltin('fs')) as { readFileSync: (path: string, encoding: 'utf8') => string };
  const files = [
    'crates/ash-core/src/cram.rs',
    'crates/ash-core/src/qbank/session.rs',
    'crates/ash-core/src/qbank/session/practice.rs',
    'crates/ash-core/src/flashcards/store.rs',
    'crates/ash-core/src/flashcards/occlusion.rs',
    'src-tauri/src/commands/study/mod.rs',
    'src-tauri/src/commands/study/sessions.rs',
    'src-tauri/src/commands/study/practice.rs',
    'src-tauri/src/commands/study/srs.rs',
    'src-tauri/src/commands/studio.rs',
  ];
  const thrown = /(?:Err|InvalidInput|InvalidImage|ok_or|ok_or_else)\(\s*(?:\|\|\s*)?"([^"]*[À-ỹ][^"]*)"/g;
  const messages = files.flatMap(file =>
    Array.from(readFileSync(file, 'utf8').matchAll(thrown), match => match[1]!));
  expect(messages.length).toBeGreaterThan(15);
  for (const message of messages) expect(formatActionErrorVi(message, 'Câu chung.'), message).toBe(message);
});
