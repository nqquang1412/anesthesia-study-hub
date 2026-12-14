# Kế hoạch triển khai có thể hoàn tác

> [Wave 6 · 14/12/2026](wave-6/REPORT.md). Đã tối ưu Thiết lập phiên học và Cài đặt theo lựa chọn của PO. Đạt kiểm thử Windows, Android giả lập và hồi quy Wave 0–5. Chưa commit, push hay phát hành.

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](wave-5/close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Đây là mốc trước Wave 6.

**14/12/2026 · Đã kiểm [0A–0F](wave-0/REPORT.md), [1A–1C](wave-1/REPORT.md), [2A–2D](wave-2/REPORT.md), [3A–3C](wave-3/REPORT.md) và [4A–4G cùng hồi quy Wave 0–3](wave-4/REPORT.md) trên Windows và Android giả lập. [Tái kiểm Wave 5 sau vá](wave-5/recheck/REPORT.md) đạt cổng QA, có thêm Xiaomi ARM64. Xem kết quả chốt ở trên.** Phân loại mức độ trong [đối chiếu](AUDIT-VALIDATION.md). Mã ngắn 01 nghĩa là UX-01, M01 nghĩa là UX-AND-01. R1 là vấn đề responsive của audit, DS là thiết kế xuyên suốt. Nhóm **M** bắt buộc sửa, **S** nên cải thiện, **N** tùy chọn, **D** hoãn. Mỗi hàng là một đơn vị review và hoàn tác. Không gộp thay đổi schema, FSRS, PDFium hoặc sync protocol.

Trong cột kiểm chứng, **F** là functional, **V** là ảnh/geometry, **A** là kiểm tiếp cận. Mỗi hàng còn phải qua [cổng chung](ACCEPTANCE-CRITERIA.md) và [kịch bản hồi quy](REGRESSION-STRATEGY.md). Tên component cũng là basename tệp .tsx trong src/features theo nhóm, hook dùng .ts, AppShell và CommandPalette ở src/app, App ở src. Tệp test cùng feature. Hoàn tác bằng hoàn nguyên thay đổi cô lập của task trên nhánh triển khai sau này, giữ dữ liệu và các lớp bảo vệ đã đạt. Không quay về bản bỏ bảo vệ để phát hành.

## Wave 0 · Ngăn thao tác khó đảo ngược

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác an toàn |
|---|---|---|---|---|
| 0A · 09,X3 · P0 M | Finish trực tiếp, draft bất đồng bộ → ConfirmDialog tối thiểu, chờ ghi và đọc lại, khóa theo ID. WorkbenchSubbar, WorkbenchView, useWorkbenchSession, WorkbenchView.test | Đầu tiên. Tranh UTC, focusMap, lỗi ghi | F 0/20, 20/20, bỏ trống, cờ, click đúp, thoát, IPC chậm/lỗi, timeout chỉ 1 kết quả. V đếm đúng, đồng hồ chạy. A Tab/Esc/Back, focus an toàn | Giữ guard hai bước tối thiểu, tắt trình bày mới, chặn phát hành nếu không có guard |
| 0B · X1,27 · P1 M | Bỏ nháp một lần, 9 confirm → phân nhóm hậu quả, migrate từng caller. WorkbenchView, Practice, Editor, Resources, SyncAndBackupPanel | 0A. Nhầm đóng kết quả với hủy, Back hai lớp | F Hủy giữ nháp, pause/resume, bỏ nhánh, xóa mục đúng ID, reset pending. V tiếng Việt 3 nền, 0 window.confirm sau di trú. A focus về trigger, không phím xuyên | Từng caller về xác nhận cũ nếu có, giữ guard nháp |
| 0C · X2,30,31 · P1 M | Picker và restore liền nhau, có đường QA → cảnh báo trước picker, ẩn đường ghi QA, kiểm pending trước reset. SettingsView, SyncAndBackupPanel, đối chiếu commands/slice1.rs | 0A. Thay kho sai và mất outbox | F Hủy trước pick 0 IPC, hủy picker không đổi DB, ZIP hỏng rollback, pausedAfterRestore. V hậu quả rõ. A nút an toàn nhận focus | Tạm vô hiệu đường QA, giữ đường picker đã bảo vệ. Không tự restore kho |
| 0D · 01,03 · P1 M | Hai bản đồ đích → registry 6 mục, guard IME và Exam. App, AppShell, keyboard.ts | Độc lập. Nhảy màn trong thi | F Alt 1…6, 229, input, modal, strict. V tooltip và đích khớp. A nav có tên và current | Giữ map chính xác, bỏ hint chưa hỗ trợ nếu cần |
| 0E · 12,13 · P1 M | Seed không theo context, nhóm action phụ thuộc khóa → reset có bảo vệ nháp, về bước mở. WorkbenchQuestionPane, WorkbenchSubbar, useWorkbenchEvidence, InlineClozeDrawer | 0A/B. Mất nội dung và lộ nguồn | F Q4 khóa → bước hợp lệ, Cloze → Setup → preview không tồn dư. V nút phiên đúng trạng thái. A Esc/Back ngoài textarea, IME an toàn | Tắt tạo ở context mơ hồ, giữ nháp đúng nguồn |
| 0F · M01,M02,M06,24 · P1 M | Header dài, CTA trong flow, chiếm vuốt → đưa prompt lên trước, dock có chỗ, chặn chấm ngoài ý muốn. App, FlashcardsView, ImageReview, SwipeableClozeStack, WorkbenchActionBar, image.css | Độc lập sau kiểm flashcard. Rủi ro lỗi cuộn, chạm hai lần | F lật/chấm 1 lần, thiếu ảnh không chấm, cuộn dài không đổi điểm. V 320–412, đủ nút ở 200%. A TalkBack đọc prompt và nút | Giữ nút rõ, tắt swipe, bố cục cuộn đơn khi dock không đủ |

## Wave 1 · Hệ thống dùng chung

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác |
|---|---|---|---|---|
| 1A · DS,05,19,20,24,29,M09 · P1 M | Kiểu 32/36/42/48 rải rác → token sizing và surface. tokens.css, crossBook.css, resources.css, image.css, studio.css | 0F. Cascade, tương phản | F đổi 3 mode và nhớ lựa chọn. V đối chiếu computed size, weight, hex, hover. A ring và hit ≥48 chạm | Bỏ theo selector feature, giữ token tương thích |
| 1B · 02,25,27,M05 · P1 M | Hành vi overlay và input phân tán → chuẩn hóa ConfirmDialog, trigger ảnh, icon, trạng thái. CommandPalette, FlashcardEditorModal, MobileEvidenceSheet | 0A/B/D,1A. Tranh focus và mất SAF fallback | F cancel/paste/chọn ảnh, loading/empty/error, đóng từng lớp. V một trigger, hai nhãn Xóa/Đóng. A đọc tên, focus trap đúng modal | Tách migration theo màn, giữ safety của 0A/B |
| 1C · DS,19,26 · P2 S | Role giấy thiếu nhất quán → chuyển theo vai trò đọc và cỡ chữ. AppShell, SettingsView, tokens.css | 1A. Sai lựa chọn đã lưu | F trở về theme cũ sau restart. V ảnh 3 nền trước/sau, 200% chữ. A không mất glyph Việt | Trả mapping cũ, không xóa preference |

## Wave 2 · Desktop

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác |
|---|---|---|---|---|
| 2A · R1,03,17,26 · P1 M | Width đồng nghĩa mobile → kiểm platform và container, rail 52, phục hồi 240, không tự co từng thẻ. AppShell, App, workbenchHelpers.ts, tokens.css | 0D,1A. Phân loại sai tablet/hybrid | F resize 700 ↔ 2048 khi đang học, giữ đích. V 700 còn rail, không pill. A đủ 6 bằng phím | Giữ Desktop rail hẹp, bỏ auto-collapse |
| 2B · R1,17,18 · P1 M | CSS và hook ghim 1120/1121, thiếu keyboard → A1/A2 theo W, divider, sheet. WorkbenchView, WorkbenchSplitRightPane, useWorkbenchEvidence, useWorkbenchPreview, workbenchHelpers.ts, tokens.css | 2A. Tranh tài liệu và selection | F kéo, đổi bên, thu mở, cập nhật test cũ tại WorkbenchView.test:1604. V 1067/1068 và 960 thấy ngay trang hoặc sheet. A mũi tên và đặt tỷ lệ không kéo | Dùng A2 khi không đủ chỗ, giữ đường đóng và strict |
| 2C · 11,14–16,18,19 · P2 S | Nhãn chen chữ và lặp metadata → căn cột, gấp ca, dịch flag, tách Insights. WorkbenchExplanationPanel, BedsideVitalsBar, ExamInsights, WorkbenchQuestionPane | 0E,2B. Mất văn bản gốc | F so text/revision và trạng thái trước/sau, không thêm Enter. V stem dài, nhãn đúng/sai và Review. A thứ tự đọc và aria-expanded | Trả pane cũ, giữ nguyên payload |
| 2D · 20,21,23,M04 · P1 M | TOC cố định và actions tranh chỗ → C1/ẩn TOC, overflow có tên. LibraryView, LibrarySidebar, LibraryBookshelf, PdfReaderToolbar, PdfReaderPane | 1A,2A. TTFR, sai trang | F mở 6 sách, tìm/tô/undo/zoom, anchor giữ. V 700–2048 toolbar một hàng ở chữ chuẩn, badge ngoài bìa. A Ctrl+F và focus menu | Trả toolbar cũ theo feature, giữ đường kệ và page |

## Wave 3 · Android

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác |
|---|---|---|---|---|
| 3A · M01–03,M07,26 · P1 M | Chrome mặc định kể cả phiên → B1 trong phiên, ngoài phiên giữ bốn tab và thử nút Thêm theo lựa chọn của PO. App, AppShell, FlashcardsView, WorkbenchView | 0F,1A,2A. Mất đường ra và OSCE | F đủ 6 đích, Back từng lớp, vào lại giữ trạng thái. V không pill chồng, inset dọc/ngang. A TalkBack và một tay | Về 4 tab và menu, không gỡ dock an toàn |
| 3B · 24,M01,M06,M09 · P1 M | Zoom/crop và cử chỉ chưa phân quyền → kiểm PNG gốc, fit, pan-y, mức thật, hành động quản lý dưới thẻ. ImageReview, FlashcardsView, SwipeableClozeStack | 0F,3A. Hở mask hoặc FSRS gấp đôi | F test blob đến trễ, Cram không lịch, Space ngoài input. V ảnh 4 góc, 1×/4×. A không cần vuốt, chữ lớn | Tắt gesture mới, phục hồi zoom cũ nếu còn đường fit |
| 3C · M04,M05 · P1 M | Reader đủ chức năng trong sheet → compact riêng và quản lý viewport. MobileEvidenceSheet, PdfReaderPane, CommandPalette | 1B,2D. Pinch và Back | F mở đúng trang, đóng về câu, IME trước sheet. V 320,412, landscape. A nút thay pinch/drag, focus về citation | Dùng full reader có đường về, giữ isolation |

## Wave 4 · Nghiệp vụ nâng cao và hoàn thiện

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác |
|---|---|---|---|---|
| 4A · 27–29,M03,M10 · P1 M | Nguồn chen bước, 31% cột phải → D1 xem, D2 luyện, form gần output. Resources, Practice, Editor, resources.css | 0B,1A,3A. Lộ bước, sai đơn vị | F pause/reopen rẽ nhánh, nguồn, so payload và 26 ví dụ. V bước đầu ở 1024, banner và output. A nhãn trường, đọc lỗi | Trả chi tiết cũ, giữ revision và non-CDS |
| 4B · 22,24 · P1 S | Vẽ nhưng chỉ sửa số → E1 và E2, history hình học. ImageEditor, ImageReview, image.css | 1A,2D,3B. Sai crop, hở đáp án | F vẽ, hủy kéo, chỉnh, lưu, mở lại, undo/redo, stale. V kiểm pixel mask. A số bằng phím/chạm, không cần kéo | Tắt thao tác trực tiếp, giữ số và hợp đồng blob |
| 4C · 02–04,19,M05 · P2 S | Fallback icon, meta và empty → đồng bộ registry, tách nhãn trang. AppShell, CommandPalette, CrossBookSearch, crossBook.css | 0D,1B. Chọn kết quả cũ | F truy vấn không dấu, rỗng, race, Ctrl+K. V icon và vị trí meta. A đọc số kết quả, IME, Escape | Trả list cũ có guard, giữ icon theo đích |
| 4D · 07,M07 · P1 M | Category và mode mặc định lệch → đồng bộ khởi tạo, phân biệt preset, CTA tóm tắt. StudySetupPanel, studyPresets.ts, useMatchingCount | 1A,3A. Sai chế độ hoặc số lượng | F không preset, preset cũ, nháp, lọc tổ hợp, giữ ca, zero. V số khớp và CTA không che form. A kiểm radio và announce | Giữ mode rõ trước tạo phiên, bỏ sticky |
| 4E · 05,06,M06–08 · P2 S | Chart thưa và bố cục lẻ → nhãn cột, mô tả n=1 và 0, giữ lịch. DashboardCharts, DashboardView, tokens.css | 1A,3A. Đếm lại quá hạn | F 84/182 ngày, đầu/cuối tuần, 0 và thiếu. V 1/3 phiên, loading. A summary bảng đọc được | Trả CSS cũ, giữ số liệu nguồn |
| 4F · 30,31,M08–09 · P1 M | QA lẫn UI thường → chẩn đoán chỉ đọc tách biệt, format vi-VN, guard ô trống. SettingsView, SyncAndBackupPanel | 0C,1B. Mất thông tin hỗ trợ hoặc SAF | F hủy picker, nhập hợp lệ, restore guarded. V 3 số liệu lẻ, đường dẫn dài. A nhãn lỗi và trạng thái | Trả chẩn đoán cũ chỉ đọc, giữ chặn đường ghi |
| 4G · AG-W,23,M10 · P3 N | Lựa chọn hàng loạt và phân biệt mục giống tên → thêm chọn trang đủ điều kiện và metadata. Studio, LibraryBookshelf, Resources | 4A/E. Chọn nhầm | F đổi trang và loại trùng. V grid 1/5/6/7 cuốn. A đọc số chọn | Bỏ bulk và metadata phụ |

## Wave 5 · Tái kiểm độc lập

| Task · audit · mức | Nguyên nhân → thay đổi và điểm chạm | Phụ thuộc · rủi ro | Chấp nhận và phép thử | Hoàn tác |
|---|---|---|---|---|
| 5A · toàn bộ · P1 M | Ảnh không đồng nhất trạng thái → chụp cặp, lưu viewport, run ID, chấm mù. tests feature, kịch bản QA và scorecard | 0–4 bắt buộc. Thiên lệch do khác dữ liệu | F cùng seed và task, V đủ ma trận trước/sau. A UIA, TalkBack, IME. Hai người kiểm lý giải chênh | Loại lượt không so được, chụp lại hai bên |
| 5B · toàn bộ · P0 M | Browser không kiểm được IPC → native QA tách kho. scripts/verify-slice4-release.ps1, tests Rust/Android, src | 5A. Hồi quy nền | F test suite, rollback, offline, sync, PDFium. V kiểm build cùng frontend. A thiết bị thật và keyboard. Đạt mọi gate mới trình PO | Dừng phân phối, bisect task bằng build QA, bảo toàn R1 |

## Wave 6 · Tối ưu hai màn theo quyết định PO sau Wave 5

| Task | Thay đổi | Kiểm chứng |
|---|---|---|
| 6A · Thiết lập phiên | Chuyển Mẫu đề và Bộ lọc, chỉnh từ tóm tắt, chặn số câu sai | Giữ lựa chọn, phân biệt xem mẫu và áp dụng, focus, cỡ chữ 200% |
| 6B · Cài đặt | Bốn tab co theo khung, phân nhóm Drive, Gói ZIP và Sao lưu | Tab bằng phím, IME, giữ lựa chọn PDF, hủy khôi phục và bộ chọn tệp |
| 6C · QA | [Báo cáo và hoàn tác theo màn](wave-6/REPORT.md) | So trước và sau với Wave 5, kiểm riêng Windows và Android, hồi quy Wave 0–5 |

## Deferred

| Task · audit | Lý do, điều kiện mở lại và cách kiểm |
|---|---|
| D1 · 10 P2 | Gắn cờ sau nộp đụng session.rs, history và sync. Sau quyết định PO về ngữ nghĩa mới, làm spec riêng trước. Phải chứng minh không sửa attempt, immutable revision hay lịch và có trạng thái cờ đọc được. Nếu không đạt, giữ cờ chỉ đọc. |
| D2 · 30,X2 P2 | Restore theo dòng có thể cần IPC mới ở slice1.rs và SyncAndBackupPanel. Sau 0C, chỉ xét nếu nhận diện đích, hủy, rollback, SAF và keyboard đều được kiểm. Nếu chưa có, giữ picker được bảo vệ. |
| D3 · 16,19 P3 | Phím tự đi tiếp và chỉnh cỡ chữ tùy vùng trong Workbench chỉ sau kiểm sử dụng thật, xung đột shortcut và reflow. Giữ Enter hiện hành, vẫn phải hỗ trợ cỡ chữ hệ thống. |

Các đề nghị lọc màu ảnh, ấn định minWidth và sửa chuỗi y khoa bằng regex bị loại. Không đưa vào backlog ngầm.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Cổng nghiệm thu](ACCEPTANCE-CRITERIA.md) · [Quyết định](DESIGN-DECISIONS.md)
