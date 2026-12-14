# Kiểm chứng và hồi quy

> [Wave 6 · 14/12/2026](wave-6/REPORT.md). Đã tối ưu Thiết lập phiên học và Cài đặt theo lựa chọn của PO. Đạt kiểm thử Windows, Android giả lập và hồi quy Wave 0–5. Chưa commit, push hay phát hành.

> [Chốt Wave 5 cho sử dụng cá nhân · 14/12/2026](wave-5/close/REPORT.md). G3, G5 đạt phạm vi PO duyệt. G6 đạt theo hai phiếu nội bộ cùng do Codex chấm. Không có hai người đánh giá độc lập hoặc quan sát người học. Đây là mốc trước Wave 6.

**[Wave 5 · 14/12/2026](wave-5/REPORT.md).** Đã tái kiểm Windows và Android giả lập, lập [bản đồ 120 vị trí](wave-5/baseline-map.csv) và [phiếu A/B](wave-5/review.html). [Lượt sau vá](wave-5/recheck/REPORT.md) có thêm Xiaomi ARM64 và kiểm ZIP cũ. Cổng QA đạt.

**Các lượt trước.** Đã ghi kết quả riêng cho Windows và Android ở [Wave 0](wave-0/REPORT.md), [Wave 1](wave-1/REPORT.md), [Wave 2](wave-2/REPORT.md), [Wave 3](wave-3/REPORT.md) và [Wave 4 kèm hồi quy Wave 0–3](wave-4/REPORT.md). Kiểm độc lập [mask bốn góc](wave-4/verify_pixels.py) bằng PNG lấy từ ứng dụng. Các mốc bên dưới thuộc đợt thiết kế.

## Đã chạy trong đợt thiết kế

- TypeScript --noEmit đạt. [check.mjs](evidence/check.mjs) chạy Vitest v5.1.2 qua API với envDir false, bỏ CI, không đọc cấu hình môi trường, chỉ lấy 22 file src. Đạt 169/169 trên mã gốc. Một số test đang bảo vệ chính hành vi cần đổi, đặc biệt click nộp và stack 768–1120.
- [Bảng ảnh](evidence/baseline.csv) do inventory.py đọc metadata và SHA-256. [gallery.mjs](evidence/gallery.mjs) dùng Chrome ghép bản xem thu nhỏ, không sửa ảnh gốc. Không gửi đi ngoài.
- Chrome 158.0.8127.108, CDP pipe, file cục bộ. [26 assertion](evidence/interactions.json) trên prototype qua [capture.mjs](evidence/capture.mjs). Gồm event phím thật qua CDP, dispatch IME tổng hợp, click DOM, kéo chuột, render bitmap và nhánh timeout bằng dịch deadline trong RAM. [AX dialog](evidence/ax.json) chỉ trích role và tên từ Accessibility.getFullAXTree. Không phải UIA, TalkBack hoặc xác nhận rào chắn Rust.
- [Viewport](evidence/viewport.csv) có 390 hàng, [dock](evidence/dock.csv) có 48 hàng, [ép chia](evidence/forced.csv) có 14 hàng. [probe.mjs](evidence/probe.mjs) chỉ ép thuộc tính tại runtime cho thử 50/50. [Kết quả và giới hạn](RESPONSIVE-SPEC.md). [Ảnh](screenshots/) gồm 10 phương án và 12 trạng thái bổ sung.
- Chưa chạy mới ứng dụng Windows native, Android, test Rust, JUnit, network, PDFium, khôi phục hay build. QEMU lỗi khởi động trước ADB. Các mốc cũ trong [HANDOFF](../../../HANDOFF.md) không chuyển thành kết quả đợt này. Không có đánh giá người dùng hoặc chứng nhận mức điểm mới.

### Tái lập từ root bằng PowerShell

Mở prototypes/index.html trực tiếp không cần cài gói. Các lệnh dưới dùng Node có sẵn, Chrome/Edge, Python chuẩn và node_modules của dự án cho Vitest. Nếu cần đặt CHROME_BIN ở tiến trình test. Các script tạo lại dữ liệu đo và ảnh trong thư mục này, nên lưu bằng chứng lượt trước nếu muốn so sánh. Không chạy lại trên ảnh gốc đã bị thay đổi mà giữ tên lượt cũ.

~~~powershell
$d = 'docs/design/ui-v2.1/codex/evidence'
python "$d/inventory.py"
if ($LASTEXITCODE -ne 0) { throw 'inventory' }
node "$d/check.mjs"
if ($LASTEXITCODE -ne 0) { throw 'Vitest' }
node "$d/gallery.mjs"
if ($LASTEXITCODE -ne 0) { throw 'gallery' }
node "$d/probe.mjs"
if ($LASTEXITCODE -ne 0) { throw 'probe' }
node "$d/capture.mjs"
if ($LASTEXITCODE -ne 0) { throw 'capture' }
node "$d/verify.mjs"
if ($LASTEXITCODE -ne 0) { throw 'verify' }
~~~

## Ma trận cần chạy sau duyệt

Tạo hai kho QA riêng cùng seed giả, ngày và múi giờ cố định, phiên có ca khóa, QBank rỗng/1/nhiều, 6 PDF kiểm thử được phép, ảnh ngang/dọc/4 góc/high DPI, thẻ thường/Cloze/ảnh thiếu blob, nguồn dài và trạm phân nhánh. Windows dùng marker của bản QA và xác nhận đích trước khởi chạy. Android package QA riêng, nhắm serial giả lập. Không sao chép token, không đọc secret. Thử Drive giả lập trước, Drive thật chỉ ở môi trường riêng khi được phép. Không xóa hoặc reset kho thật.

| Luồng | Các điểm phải đo ở cả R1 và ứng viên |
|---|---|
| Shell và tìm | Từng Alt+1…6, Ctrl+K, Tab/Shift+Tab, phím đóng, xoay màn hình, cửa sổ nhỏ, máy tính cảm ứng. IME Telex/VNI gồm gõ số, compositionstart/end, 229, contenteditable, dialog con. Tìm đủ/không dấu, zero, delayed results, mất focus, Back. |
| QBank | Setup cũ/mới, Tutor, khóa Q2–Q4, trả lời sai/đúng, gạch, gợi ý, cờ, sửa mức, tạo Cloze tại chỗ, đổi PDF và preview. Chặn phím khi focus input/nút. Xác minh focusMap không mất khi mở dialog. |
| Exam | Thật/nháp, 0/20, 19/20, 20/20, cờ và bỏ trống. Submit giữa 2 draft đảo thứ tự, lỗi ghi, double click, giữ Enter, timeout khi xác nhận, sleep/resume, reload, mở lại. Gọi IPC bị cấm trực tiếp, kiểm exam_active và không có ảnh/đáp án trả muộn. |
| FSRS và ảnh | So lịch, log, outbox trước/sau với clock cố định. Lật/chấm 1 lần và thử chấm khi chưa lật. Crop bốn mép, overlap, 1×/4×, xoay, mất pointer, undo, lỗi blob, stale khi đổi kho. So pixel biên mask và so byte ảnh gốc khi mở. |
| PDF | Kệ 0/1/6, SAF đúng/sai, FTS5, điểm khớp, vị trí đọc, preview không ghi, annotation, history, pinch, chọn chữ, TOC, đổi split, đóng tài liệu. So p95 và TTFR với cùng corpus theo benchmark gốc. Báo riêng cache nguội/nóng. |
| OSCE/Sổ tay | 4 trạm và 3 mục đã duyệt, đủ 26 ví dụ gốc. Lặp nguồn cũ và revision mới, pause, rẽ nhánh và hủy, giữ lời giải ẩn, output không tồn dư, không ghi dữ liệu nhập thử. |
| Backup và đồng bộ | ZIP tự động, thủ công có/không PDF, ZIP hỏng, hủy picker, rollback thay kho, pausedAfterRestore, resume/reset với outbox chờ. Hai kho mock cùng hội tụ, lặp sự kiện, mất mạng khi upload. Ghi ms và tính toàn vẹn ZIP kể cả lúc máy bận, tách trường hợp vượt 1 s đã biết. |
| Native và ngoại tuyến | Windows 100/125/150/200%, AVD API 35, ARM64 khi được phép, 3 surface, dark Reader thật, UIA, TalkBack, Gboard, cỡ chữ, gesture navigation, offline cold start. Xác minh package không CDN, 0 quyền cấm, 16 KiB, allowBackup/extractNativeLibs false, schema v1 và non-CDS. |

## Đối chiếu hình ảnh, tác vụ và quyết định

1. Gắn ID run, commit, hash build, OS/WebView, seed, theme, viewport, inset, scale, state, focus, rect, timestamp cho mỗi cặp. Dựng lại đủ 120 vị trí cũ, bổ sung màn chưa có trong [ma trận](RESPONSIVE-SPEC.md), trạng thái modal/lỗi/preview, 1067–1069 và biên theo container. Thay ảnh nhầm bằng ảnh đúng trong lượt mới. Không thay hồ sơ cũ.
2. So cùng dữ liệu và viewport thực. Chờ font, ảnh và transition hoàn tất. Ổn định clock bằng fixture và ghi rõ nếu phải che số động trong bản diff. Không che vùng câu hỏi, PDF, đáp án, cảnh báo hay lệnh. Xem cả diff, ảnh gốc, cây hỗ trợ và test click. Không dùng một ngưỡng pixel chung để bỏ qua sai khác.
3. Tổ chức tác vụ ẩn tên phiên bản theo thứ tự AB/BA giữa người học. Đề xuất thăm dò với 5–8 người đa dạng thói quen phím/chạm, không suy rộng thống kê. Thực hiện hủy nộp, tra một trang rồi quay về, lật và chấm thẻ, tìm trạm, tạo và sửa hai vùng. Ghi hoàn thành độc lập, click nhầm, cuộn trước hành động, thời gian, lần đổi pane và ý kiến sau phiên dài. Không thu dữ liệu bệnh nhân.
4. Chạy tsc, Vitest với envDir false, cargo test --workspace, cargo clippy --workspace --all-targets -- -D warnings, test Kotlin liên quan và kiểm ngoại tuyến theo hướng dẫn repo trong môi trường QA không chứa tệp bí mật. Dùng cổng QA cho gói QA. Khi được phép phát hành, dùng đúng quy trình [HANDOFF](../../../HANDOFF.md), không thay gate phát hành bằng QA. Yêu cầu SLICE4_VERIFY_PASS=True.
5. Nếu vi phạm G0–G5, dừng promotion, lưu bằng chứng đã khử dữ liệu riêng, khoanh task theo Wave, trả về giao diện đã an toàn, chạy lại test lỗi và luồng liền kề trên kho riêng. Không rollback bằng cách sửa DB thật. Chỉ cập nhật baseline sau tái kiểm độc lập và quyết định PO.

[Phiếu tái kiểm trống](evidence/retest.csv) dùng cho từng lượt, không có dòng đã đạt giả định.

[Tóm tắt cho PO](EXECUTIVE-SUMMARY.md) · [Cổng điểm](ACCEPTANCE-CRITERIA.md) · [Đối chiếu](comparisons/index.html)
