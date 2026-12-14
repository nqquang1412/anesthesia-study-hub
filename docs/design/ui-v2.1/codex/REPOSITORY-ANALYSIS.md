# Mốc kiểm tra và đường đi của dữ liệu

Ngày 14/12/2026 · `main` theo `origin/main`, HEAD `fdd4191`. Bộ cài R1 dùng mã `9b84ea3`. `git diff --stat 9b84ea3 HEAD -- src src-tauri` trống. Nhánh sau phát hành có thay đổi tối ưu sao lưu và kiểm thử. Sự tương đồng frontend cho phép đối chiếu mã với ảnh R1, không đồng nhất mọi binary với HEAD.

## Phạm vi và quyền sở hữu

Đã mở [HANDOFF](../../../HANDOFF.md), [AGENTS](../../../../AGENTS.md), kiểm tra lịch sử 5 commit, trạng thái, các tài liệu thiết kế, kế hoạch và bằng chứng trong cây dự án. Chỉ thấy AGENTS ở root. Khi bắt đầu có hai đường dẫn chưa theo dõi của Antigravity, [audit cho PO](../../../review/ui-ux-audit.md) và [bộ PNG](../../../review/ui-ux-audit/). Đây là báo cáo tổng hợp UI/UX tìm thấy, gồm cả mục 9 và hai phụ lục. Không thấy bản PO riêng thứ hai, skill cục bộ hay nghiên cứu Qiaomu trong repo. Chưa xác minh ai đang sửa gì bên ngoài cây này. Giữ nguyên audit, HANDOFF, sản phẩm, bộ cài và dữ liệu. Báo cáo thiết kế này là bản bàn giao riêng theo cổng duyệt.

| Nguồn đối chiếu | Phát hiện chi phối phương án |
|---|---|
| [Kiến trúc gốc, mục 4–7](../../../specs/2026-12-09-anesthesia-study-hub-rs-design.md), [roadmap, mục 4–6](../../../specs/2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) | Tài liệu “4 trụ cột” và các số v1.x mang tính lịch sử. App thực có 6 đích, bản đóng gói 0.2.0. |
| [UI v2](../../2026-12-12-ui-v2-design-system-and-rollout-plan.md), [7 mockup và phần duyệt](../../mockups-v2/README.md), [hướng dẫn R1](../../../guides/2026-12-14-ui-v2-0.2.0.md) | Sidebar 240/52, 3 mặt đọc, 4 tab Android đã duyệt. Đoạn cũ ghi danh mục trống đã bị mốc R1 gồm 7 mẫu thay thế. |
| [Mục tiêu và luyện nháp](../../../specs/2026-12-13-post-wave-3-study-filters-goals-and-practice-design.md), [FTS5](../../../specs/2026-12-13-wave-4-phase-2-cross-book-fts5-design.md) | Giữ ca có thể đổi số câu lấy. Exam thật và nháp đều khóa tìm kiếm. Cache tách khỏi ZIP. |
| [Studio](../../../specs/2026-12-13-wave-4-phase-3-flashcard-studio-design.md), [OSCE](../../../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) | Che ảnh ở Rust trước IPC, giữ revision khi luyện, nguồn và non-CDS luôn khả dụng. |
| [QA phát hành](../../../benchmarks/2026-12-13-ui-v2-release-readiness.md) và [nội dung R1](../../../benchmarks/2026-12-13-ui-v2-content-review.md) | Các kết quả cũ chỉ là mốc hồi quy. Không thay payload hay suy ra v2.1 đã nghiệm thu. |

## Kiến trúc thực tế

- [package.json](../../../../package.json), [vite.config.ts](../../../../vite.config.ts) và [Cargo.toml](../../../../Cargo.toml) xác nhận React 19, TypeScript, Vite, Tailwind v4, Lucide và 5 thành viên Rust. [Tauri](../../../../src-tauri/tauri.conf.json) mở 1280 × 820, không khai báo minWidth, CSP cục bộ cho IPC, ashmedia và ashpdf. [Manifest](../../../../src-tauri/gen/android/app/src/main/AndroidManifest.xml) có adjustResize, allowBackup và extractNativeLibs đều false.
- [App.tsx](../../../../src/App.tsx) điều phối activeSection, overlay, theme và cờ Exam. AppShell quản lý chrome và sidebar. State qua hooks/props, refs xử lý vòng đời và phím tắt. CommandPalette tách tìm nội dung với CrossBookSearch. Không cần store toàn cục mới. [keyboard.ts](../../../../src/lib/keyboard.ts) đã có guard, kiểm tất cả handler riêng dùng cùng quy tắc.
- WorkbenchView kết hợp useWorkbenchSession, useWorkbenchEvidence, useWorkbenchPreview, useWorkbenchKeyboard. [tauriApi.ts](../../../../src/lib/tauriApi.ts) là ranh giới DTO, một số mã Studio gọi invoke trực tiếp. [session.rs](../../../../crates/ash-core/src/qbank/session.rs) kiểm hạn, khóa tuần tự và ghi attempt. Practice có hàng lệnh riêng. Tutor tự có mức gợi ý, đổi mức dựa trên lastLogId. Không tạo lượt chấm thứ hai khi thay dock.
- LibraryView → PdfReaderPane → PdfPageCanvas cùng các hook chọn chữ, viewport, history và annotations. Rust/PDFium cấp ảnh trang. Cache tìm kiếm có checkpoint. Ảnh ôn và ảnh biên tập đi hai luồng riêng. ImageReview dùng seq chống trả lời muộn và URL blob. Tái cấu trúc khung ngoài, giữ phép đổi tọa độ trang và vòng đời tài liệu.
- ash-storage quyết định đường dẫn. Windows dùng marker UTF-8 không BOM và data dưới project root. Android dùng filesDir/ash_data qua ash-android-bridge, SAF. ash-core giữ SQLite v1, question_revisions bất biến, FSRS-5, backup. ash-sync đồng bộ tùy chọn. Tự học ngoại tuyến, Google Drive cần mạng khi sử dụng. ZIP sao lưu kho khác ZIP đồng bộ sự kiện. Reset sau restore cần xử lý hàng đợi riêng.

## Công cụ đã kiểm tra

| Công cụ | Kết quả và phạm vi |
|---|---|
| Codex | Có shell, xem ảnh, web, Node, Framelink Figma MCP. Không có file Figma đích. Không thấy MCP Playwright hoặc Qiaomu khả dụng trong phiên. Đã đọc [từ điển cục bộ](DESIGN-RESEARCH.md). |
| Windows | Chrome và Edge có sẵn. Node 24.22.1, Python 3.12, Selenium, PIL, assembly UIAutomationClient khả dụng. Playwright không resolve trong Node dự án hoặc Python, không có driver trình duyệt trên PATH. Dùng CDP pipe với profile tạm, chặn HTTP(S), xóa profile riêng khi thoát. Không mở Portable trên kho mặc định. |
| Android | adb, emulator 37.3.10, AVD StudyHub_QA_API35_20261212 và gmhs_qa_pixel. Chỉ định riêng emulator-5582, thử read-only, không lưu snapshot. Tiến trình QEMU thoát 0xC0000135 trước khi ADB thấy thiết bị, kể cả khi nạp dev-env và thư mục lib64 cho tiến trình. Chưa cô lập được DLL cụ thể. Không đụng Xiaomi, không cài APK hay cấp quyền. |
| Test | Vitest + jsdom, 22 tệp. [Runner riêng](evidence/check.mjs) bỏ CI, envDir false, chỉ lấy src. 169/169 đạt trong 5,29 s. Không chạy Cargo, build, ký, Drive hoặc cổng phát hành. Không thấy bộ so ảnh tự động được Git theo dõi tương đương 120 PNG. |
| Chứng cứ | [Bảng băm](evidence/baseline.csv), [phân tích CSS](evidence/css.csv), [mã đo Chrome](evidence/capture.mjs). Ảnh native và mô tả UIA ban đầu thuộc Antigravity. Cây AX mới lấy trong Chrome. |

Các lệnh được dùng lại trong [chiến lược hồi quy](REGRESSION-STRATEGY.md). Không có cài đặt plugin, tải executable, thay đổi cấu hình máy hay gửi ảnh và dữ liệu học đi ngoài.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Thẩm định](AUDIT-VALIDATION.md) · [Quản trị thành phần](COMPONENT-GOVERNANCE.md)
