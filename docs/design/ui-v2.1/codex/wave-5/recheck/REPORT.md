# Wave 5 · Tái nghiệm thu sau vá bảo mật

> [Lượt tiếp theo về G3 và G5](../pdf/REPORT.md) đã kiểm PDF và Drive thật trên hai kho Windows. Các giới hạn dưới đây thuộc lượt sau vá bảo mật.

**14/12/2026 · Đạt cổng kỹ thuật QA trên Windows và Android. Chưa nghiệm thu trọn bộ G0–G6.** Dừng trước Wave 6. Chưa stage, commit, push, gắn tag hoặc phát hành. HEAD vẫn là main tại fdd4191. [Lượt đầu](../REPORT.md) được giữ để đối chiếu. [Mã băm bản dựng](build.json) · [Kết quả QA](gate.txt) · [Quét bảo mật](scans.txt) · [Bộ kiểm hồ sơ](check.py).

## Bảo mật

- Nâng rusqlite 0.35 lên 0.44 và libsqlite3-sys 0.33 lên 0.41. Chuyển tham số LIMIT và OFFSET của FTS5 từ usize sang i64 sau khi đã giới hạn cursor. Giữ SQLite schema v1, FTS5 và tính năng backup. [Khuyến cáo SQLite](https://rustsec.org/advisories/RUSTSEC-2026-0459.html).
- Nâng zip 2.6.1 lên 9.9.0. Hai crate dùng chung cấu hình workspace với DEFLATE qua zlib-rs. Giữ các giới hạn khi đọc ZIP. Tệp khai sai kích thước bị từ chối trong bước đọc với corrupt_entry, trước bước kiểm tỷ lệ. Tệp vượt tỷ lệ vẫn bị chặn với decompression_bomb. Kiểm cả hai mã lỗi. [Khuyến cáo ZIP](https://rustsec.org/advisories/RUSTSEC-2026-0548.html).
- cargo audit quét 475 gói, từ 7 lỗ hổng về 0. npm audit cũng trả 0. Còn một [cảnh báo bảo trì chrono](https://rustsec.org/advisories/RUSTSEC-2026-0543.html) 0.4.45, chưa có bản vá. Cargo.lock còn tham chiếu tùy chọn từ serde_with. Không có chrono trong ba cây phụ thuộc chạy và dựng ứng dụng với tauri/custom-protocol. [Kiểm lại bằng PowerShell](security.ps1) sẽ báo lỗi nếu chrono được kích hoạt. Không tắt cảnh báo RustSec.
- Gitleaks quét lại 154 commit. [Sáu vị trí cũ](../scans.txt) là năm trường answerKeyFingerprint của fixture GMHS và chuỗi thử cục bộ để mã hóa rồi giải mã trong spike_seal_unseal_self_check. Chỉ ngoại lệ sáu fingerprint theo commit, tệp, quy tắc và dòng trong [.gitleaksignore](../../../../../../.gitleaksignore). Sau phân loại, không còn phát hiện. Phạm vi quét là lịch sử Git, chưa bao gồm thay đổi chưa commit. Không sửa lịch sử.
- Còn cảnh báo công cụ về kích thước chunk Vite, API Gradle cũ và quyền gọi native của Java khi kiểm APK. Không đổi cấu hình máy hoặc hạ ngưỡng cổng kiểm.

## Ba môi trường độc lập

Hai lần chạy cổng QA đạt SLICE4_QA_PASS=True. Đã đối chiếu 291 tệp đầu vào của bản QA với cây làm việc và 11 tệp dist với Wave 5 trước vá. 8 font cục bộ, không CDN. Bốn SHA-256 phân phối R1 vẫn khớp. Windows EXE và PDFium tổng 20.646.912 byte. APK ARM64 tối ưu 22.834.799 byte. [Cả bốn APK QA](android-package.json) có chữ ký v2, đúng zipalign, không có quyền cấm, allowBackup, extractNativeLibs và cleartext đều tắt. ELF ARM64 đạt 16 KiB. Hai gói chạy thử có cùng thư viện native với hai gói tối ưu theo từng ABI. Không chạy cổng phát hành.

Rust workspace 214 đạt. Hai ca bỏ qua mặc định đã chạy riêng, gồm upload gián đoạn 650 MiB với Drive giả lập và benchmark sao lưu. Sáu lượt sao lưu trên bản sao SQLite QA Xiaomi mất 17,6–22,9 ms. Clippy, TypeScript, 219/219 Vitest, 9/9 Kotlin và build đạt. Đã chạy lại bộ kiểm hồ sơ Wave 0–5 và phiếu A/B ngoại tuyến.

| Phép thử | Windows 11 WebView2 | Android 15 AVD API 35 | Xiaomi ARM64 API 37 |
|---|---|---|---|
| Ảnh và tác vụ | [114 trạng thái](windows-screens.json) đối chiếu được với R1 | [34 trạng thái](android-screens.json) đối chiếu được với R1 | [27 trạng thái](xiaomi-screens.json) ở 392 × 872 CSS px |
| Exam | [Biên bản](windows.jsonl), [20/20](windows-full20.png) | [Biên bản](android.jsonl), [20/20](android-full20.png) | [Hủy ở 19/20](xiaomi-nineteen.png), [nộp đủ](xiaomi-full20.png), giữ cờ sau nạp lại |
| Cả bốn trạm OSCE | [10/10 đường đi](osce-9572.json) | [10/10](osce-9573.json) | [10/10](osce-9574.json) |
| Lượt trả lời / ôn / outbox | [41 / 42 / 66](windows-db.jsonl) | [41 / 42 / 66](android-db.jsonl) | [26 / 27 / 35](xiaomi-db.json) trên tập tác vụ rút gọn |
| ZIP có CRC đúng | [3/3](windows-zip.json) | [3/3](android-zip.json) | [2/2](xiaomi-db.json) |
| Nạp lại khi WebView ngoại tuyến | [Đủ 6 sách, 7 phiên](offline-9572.json) | [Đủ 6 sách, 7 phiên](offline-9573.json), [khởi động nguội 703 ms](android-cold.txt) khi không có mạng mặc định | [Mở gói lần đầu 815 ms](xiaomi-start.txt), không thay đổi mạng máy thật |

**Hồi quy Wave 0–4.** Mỗi bên Windows và AVD đạt 27 hộp xác nhận, 108 tổ hợp điều khiển, 48 chân thanh bên, 216 tổ hợp thẻ, 15 lượt tra nguồn, 20 khung Reader, 24 ca tìm liên sách, 7 cỡ Setup và 26 ví dụ học liệu. Đã kiểm hết giờ khi đang xác nhận, từ chối nộp, phím tắt, composition 229, hủy chọn tệp, xóa nháp, đổi kích thước, hoàn tác, làm lại, tô sáng và chấm đúp. Gboard, Back, SAF và [xoay ngang](android-avd-rotation.png) trên AVD. Các kiểm tra DPI và font hệ thống đủ mức đã lưu ở lượt đầu. 148 trạng thái đối chiếu lại theo ID, viewport và theme là tập con của 178 cặp gốc.

**Học liệu và dữ liệu.** Ba nền tảng có cùng hash 20 revision. Không trùng session item, quick_check đạt, 0 lỗi khóa ngoại. Lượt luyện tự do qua IPC kiểm đúng revision, prompt, đáp án, nguồn, ẩn lời giải trước khi lật, pause/resume và từ chối bước cũ. Xiaomi có một lượt thử bỏ dở do bộ kiểm ban đầu so sai định dạng lỗi stale_step. Đã sửa bộ kiểm và chạy lại toàn bộ các nhánh. Cả ba bên đều đạt so pixel bốn mặt hỏi 2040 × 1728. Không thay học liệu hoặc thẩm định y khoa.

**Tương thích ngược.** Đã thử ZIP từ Wave 5 trước vá, SHA-256 1eddc306a7d5e0be9e8ce814b9a1323e46a542a1a1e6ae1c57623f65d7b8168d. [Windows](legacy-9572.json) và [AVD](legacy-9573.json) phục hồi 3 phiên, 6 PDF từ ZIP cũ rồi khôi phục lại 7 phiên từ ZIP mới. Toàn bộ chỉ số đã đo, kể cả hash FSRS, revision và outbox, khớp trước và sau trên [Windows](windows-roundtrip.jsonl) và [AVD](android-roundtrip.jsonl).

**Máy thật.** Gói ASH Wave 5 QA dùng ID app.anesthesiastudyhub.rs.wfivefix với dữ liệu tổng hợp. Bản cài khớp SHA-256. [Reader](xiaomi-reader.png), [tra nguồn](xiaomi-split.png), [hộp nộp](xiaomi-exam-submit.png), [bốn mức chấm](xiaomi-ratings.png). DPR 2,75, visualViewport rộng 392,73 CSS px. Chênh 1 px khi làm tròn body, documentElement rộng 392/392. Cả bốn tâm nút nhận chạm, mỗi nút cao 56 px. Đã dừng app QA, đóng các cổng, tắt AVD và xóa khóa ký tạm. Giữ gói và dữ liệu thử trên Xiaomi theo phê duyệt. Không tác động ứng dụng chính.

## Khả năng tiếp cận và hiệu suất

[UIA](windows-confirm-ax.json) và [UIAutomator](android-confirm-ax.json) xác nhận focus bàn phím mặc định tại nút quay lại. [TalkBack](android-talkback.json) trên AVD dùng sự kiện chạm giả lập tại màn hình 1080 × 2400. Tám ảnh có vòng focus khớp tọa độ từng node. Từ [hộp thoại](tb-0.png) đi qua [tiêu đề](tb-1.png), [cảnh báo](tb-2.png), [đồng hồ](tb-3.png), [quay lại](tb-4.png), [xác nhận](tb-5.png) rồi ngược về [quay lại](tb-6.png) và [đồng hồ](tb-7.png). Chưa nghe âm thanh. Tương phản tối thiểu đã đo trong hộp là 5,83 cho chữ và 13,63 cho vòng focus.

**PDF.** Tệp gốc ở data/tmp/bench_500mb.pdf không còn. [Bộ tạo](corpus.py) dựng 530 trang 612 × 792 pt, ảnh RGB 600 × 560 không nén mỗi trang, 534.519.459 byte, SHA-256 cc6f84badad8d2ecf3cfe977db2a555c08e33419cd763c2214b830977be4feeb. Bản trước vá là Wave 5 tối ưu với frontend giống hệt. Đã đối chiếu SHA của EXE và APK trước vá. Mỗi loạt 20 lần mở lại sách bằng ID mới, yêu cầu trang 1 ở 150%, lặp trang 1 rồi nhảy trang 450 ở 100%. Đo đến khi Image.decode hoàn tất. Có thể còn cache của hệ điều hành. Đây không phải phép đo riêng PDFium. Lần đầu chạy ứng viên trước. Lần hai đảo thứ tự. Các ô là trung vị / p95, đơn vị ms.

| Trang 1 lần đầu | Trước vá | Sau vá |
|---|---|---|
| Windows, loạt 1 | [124,3 / 148,7](pdf-9582.json) | [134,6 / 174,1](pdf-9572.json) |
| Windows, loạt 2 | [112,3 / 123,6](second-9582.json) | [113,8 / 133,4](second-9572.json) |
| AVD, loạt 1 | [240,2 / 340,3](pdf-9583.json) | [254,1 / 377,9](pdf-9573.json) |
| AVD, loạt 2 | [240,2 / 340,7](second-9583.json) | [240,7 / 339,6](second-9573.json) |

Loạt 2, p95 trang 1 lặp là 0,2 ms trên Windows và 265,3 ms trên AVD sau vá. p95 nhảy trang trên AVD từ 177,1 lên 262,4 ms, loạt 1 từ 197,1 lên 199,7 ms. Chưa loại trừ hồi quy. Cả hai bản vượt mốc tham chiếu 50 ms khi đo đến giải mã ảnh trên corpus thay thế. Chưa thể kết luận theo [benchmark gốc](../../../../../benchmarks/slice-0-gate-report.md). Tệp fetch-*.json ghi riêng thời gian đến khi nhận đủ byte PNG.

## Quyết định

- G0–G2 và G4 đạt các kịch bản đã ghi. Không phát hiện P0 mới. Chưa phủ mọi thứ tự lỗi ghi và sleep/resume thật.
- G3 còn thiếu nghe TalkBack, Telex/VNI vật lý và đo đủ mọi chỉ báo. Máy Windows chỉ có en-US.
- G5 đạt cổng QA, còn kiểm hiệu suất chuẩn và Drive thật. Drive chỉ dùng mock. Chưa có môi trường Drive riêng được phép cho lượt này. Windows đã mô phỏng offline trong WebView, chưa kiểm mở nguội khi toàn máy ngắt mạng.
- G6 giữ chưa xác minh theo PO. Chưa có hai [phiếu độc lập](../review.html) và quan sát người học. Không thay điểm hoặc baseline. Dừng trước Wave 6.

Tại root, chạy PowerShell 5.1 với [security.ps1](security.ps1) để quét lại. Chạy Python 3 cùng Pillow bằng lệnh dưới để kiểm 119 mã băm dữ liệu, đối chiếu với bằng chứng Wave 4–5 và tính lại kết quả.

~~~powershell
python -X utf8 docs/design/ui-v2.1/codex/wave-5/recheck/check.py
~~~
