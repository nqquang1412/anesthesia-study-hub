# Rà soát IPC ghi kho · #211

Đối chiếu các nơi gọi trong `src/` với `origin/main` tại `17041f7`. Bảng dùng tên hàm của `ashApi` trong `src/lib/tauriApi.ts` hoặc tên IPC khi gọi trực tiếp. “Có” nghĩa là lệnh đi qua `runStoreWrite`, kể cả qua hàm bọc.

| Lệnh | Nơi gọi | Trước | Sau |
| --- | --- | --- | --- |
| `flashcardListDecks` (Rust có thể tạo bộ mặc định), `flashcardCreateDeck`, `flashcardUpdateDeck`, `flashcardDeleteDeck` | FlashcardsView | Chưa | Có |
| `flashcardReviewCard`, `flashcardSetSuspended`, `flashcardDeleteCard` (đơn và từng thẻ trong lô) | FlashcardsView | Chưa | Có |
| `flashcardCreateCard`, `flashcardUpdateCard`, `flashcardImportImagePath`, `flashcardImportImageBytes`, `flashcardCaptureImageAndroid`, `flashcardPickImageAndroid` | FlashcardEditorModal | Chưa | Có |
| `flashcardCreateCard`, `studio_save_image` | InlineClozeDrawer, ImageEditor | Có | Có |
| `libraryImportPdfPaths`, `libraryPickAndImportPdfsAndroid`, `libraryUpdateBookMetadata`, `libraryDeleteBook`, `syncGoogleRunNow` | LibraryView | Chưa | Có |
| `libraryOpenBook` (ghi `last_opened_ms`) | usePdfViewportScroll | Chưa | Có |
| `librarySaveReadingPosition` | usePdfViewportScroll | Có | Có |
| `libraryCreateHighlight`, `libraryUpdateHighlight`, `libraryDeleteHighlight`, `libraryCreateBookmark`, `libraryUpdateBookmark`, `libraryDeleteBookmark` | usePdfAnnotations, usePdfHighlightHistory (hoàn tác và làm lại), LibraryView (đổi tên, xóa dấu trang) | Chưa | Có |
| `studio_exam` có `item` (gắn hoặc gỡ nhãn) | ExamInsights | Chưa | Có |
| `gmhsImportBuiltinQBank`, `qbankImportGmhsZip`, `qbankPickAndImportGmhsZipAndroid` | SettingsView | Chưa | Có |
| `syncExportLocalZip`, `syncImportLocalZip`, `syncGoogleSignIn`, `syncGoogleSignOut`, `syncGoogleRunNow`, `syncResumeAfterRestore` | SyncAndBackupPanel | Chưa | Có |
| `syncDriveListBooks` (lưu ID thư mục), `syncDriveUploadBook`, `syncDriveDownloadBook` | SyncAndBackupPanel, kể cả từng cuốn và các bước sau truyền | Chưa | Có |
| `backupRunDailyAutoCheck`, `backupExportZipDialog` | SyncAndBackupPanel | Chưa | Có |
| `studyCreateSession`, `studyObserveClock`, `studyLockExamCaseStep`, `studySubmitTutorItem`, `studyPauseTutorSession`, `studyResumeTutorSession`, `studyFinishOrAbandonSession`, `srsOverrideReview` | useWorkbenchSession | Có | Có |
| `studyUpdateItemDraft`, `practiceApply`, `practiceCreateSession`, `practiceCramQuestions` | useWorkbenchSession, sessionDrafts (nhánh `alreadyTracked` nằm trong `writeDraft`) | Có | Có |
| `resource_draft`, `resource_validate`, `resource_save` | Editor | Có | Có |
| `resource_note`, `resource_discard`, `resource_delete`, `resource_resolve_conflict`, `resource_schedule`, `osce_start`, `osce_pause`, `osce_finish` | Resources, Practice tùy thao tác | Có | Có |
| `osce_step`, `osce_rate` | Practice | Có | Có |

## Các đường nằm ngoài cổng ghi cả trước và sau

| Lệnh | Nơi gọi | Lý do |
| --- | --- | --- |
| `backupConfirmRestore`, `syncResetFromDrive` | SyncAndBackupPanel | Sở hữu cổng `beginStoreRestore`. Tự xếp hàng sẽ chờ chính mình. |
| `backupPreflightInternal`, `backupPreflightZipDialog`, `backupCancelRestorePreflight`, `syncGoogleCancelSignIn` | SyncAndBackupPanel | Quản lý vé kiểm tra hoặc hủy lượt đăng nhập. Phải cho phép hủy và dọn tài nguyên. |
| `flashcardPickImageFile`, `libraryPickPdfFiles`, `qbankPickGmhsZipWindows` | FlashcardEditorModal, LibraryView, SettingsView | Chỉ chọn đường dẫn. Chốt thế hệ trước khi chọn và kiểm tra tại lệnh nhập, kể cả khi phải bấm Nhập gói riêng. |
| `studio_exam` chỉ có `session`, `osce_resume`, `osce_history` | ExamInsights, Resources | Chỉ đọc. Hàm `request(op)` trong resources/model chuyển tiếp lệnh, kiểm tra ở nơi gọi. |
| `studio_cram`, `studio_card_action`, `practiceCramQuestions`, `practiceApply` với `openItem`, `studio_image` | Studio, WorkbenchView, ImageReview, OcclusionThumbnail | Trạng thái luyện tập hoặc hiển thị ảnh trong bộ nhớ, không ghi dữ liệu học vào kho. |
| `ui_prefs_set`, `set_system_bar_theme`, `set_window_title` | uiPrefs, App, AppShell | Tùy chọn giao diện và cửa sổ tách khỏi kho học. |
| `library_retry_pdf_index`, `library_pdf_index_visibility`, `libraryBeginBookSearch`, `libraryCancelBookSearch`, `libraryCloseBook` | CrossBookSearch, App, usePdfBookSearch, usePdfViewportScroll, workbenchHelpers, MobileEvidenceSheet | Điều khiển chỉ mục, phiên tìm kiếm hoặc giải phóng PDFium. |
| `dashboardGetSnapshot`, `flashcardListDecks` | App, DashboardView, InlineClozeDrawer, ImageEditor | Rust có thể xử lý bài thi hết hạn hoặc khởi tạo bộ mặc định theo kho đang mở. Không mang nội dung chỉnh sửa từ kho cũ. Các nơi gọi này ngoài phạm vi #211. |
| `studyGetSessionState` | useWorkbenchSession, WorkbenchView, ResumeSessions | Ngoài phạm vi #211. Cần rà riêng vì `crates/ash-core/src/qbank/session.rs` có thể cập nhật đồng hồ, câu hiện tại hoặc nộp bài hết hạn. Kiểm tra thế hệ trước hoặc sau một số lời gọi chưa tương đương với chờ cổng. |

Các hàm chỉ khai báo trong `tauriApi.ts` như `libraryImportPdfPath`, `libraryPickAndImportPdfAndroid`, `spikePickAndImportPdf` và `backupCreateArchive` chưa có nơi gọi trong ứng dụng.

`src/lib/storeWriteCoverage.test.ts` kiểm tra cú pháp lời gọi trực tiếp qua `ashApi`, `invoke` và `request`. Khi thêm lệnh, cần kiểm tra cả tác dụng phụ ở Rust. Chốt này không lần theo bí danh hay xác minh hành vi bên trong IPC. Cổng chặn trước khi gửi và loại kết quả cũ, không thể thu hồi IPC đã gửi nếu quá hạn chờ 1.500 ms.
