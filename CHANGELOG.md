# Lịch sử Phát hành (Changelog) — Anesthesia Study Hub RS

Tài liệu này ghi nhận các thay đổi đáng chú ý theo định dạng [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/), sử dụng tên phiên bản thực tế của ứng dụng (`src-tauri/tauri.conf.json` / `package.json`).

---

## [Unreleased]

### Đã thay đổi & Bổ sung
- **Bento Dashboard `Hôm nay` & lưới Học phần 2 tầng (`#521`, `#522`):** Nâng cấp màn `Hôm nay` sang Clinical Telemetry Bento Dashboard, bố cục học phần 2 tầng chống gãy dòng và giữ vùng chạm cảm ứng `>= 48 dp` trên `Red Magic Astra`.
- **Đại tu `Bàn học`, Callout Giải thích & Bento `Kết quả Thi thử` (`#523`, `#524`):** Tinh chỉnh hệ thống thẻ câu hỏi, callout lời giải lâm sàng và bảng KPI kết quả thi thử chuẩn tương phản trên cả `Dark Hybrid` lẫn `Light Ivory`.
- **Đại tu `Điểm yếu`, `Xưởng thẻ che ảnh` & `Cài đặt 4-tab Bento` (`#525`, `#526`):** Mở rộng lưới `@container` chuẩn (`caps.container: 4 → 3`), gỡ nợ `ds-debt.json` xuống `35` site, sửa gãy dòng và thêm split-view `InlineClozeDrawer` trong `Điểm yếu`.
- **Khép kín Hướng 2 — Vòng lặp Ghi nhớ Sâu (`#527`, `#528`, `#529`, `#530`, `#531`):** Bổ sung lệnh đọc `knowledge_list_book_study_links` (`154 → 155` IPC) kèm ngăn `Liên kết học` (`PDF → QBank & Thẻ FSRS-5` theo trang và chương); thêm sân khấu `Phản xạ 5 phút` trong `Sổ tay` (`21` thuốc `ISO 26825` · `20` thang điểm & công thức) cùng `2` lối tắt `1` chạm trên Bento `Hôm nay` (tự khóa khi `Thi thử nghiêm ngặt`).
- **Bento `Quản lý Thẻ ghi nhớ` & Tạo thẻ Cloze từ `Tìm xuyên giáo trình` (`#534`):** Thay dòng `Tạm hoãn: N` rời rạc bằng dải KPI Bento `4` ô (`Đến hạn hôm nay`, `Cloze & Che ảnh`, `Gắn nguồn học liệu`, `Tạm hoãn` — không lặp tổng số thẻ); bổ sung khung `Master–Detail` `2` cột ở `@container flashcards (width >= 50rem)` với ngăn xem trước thẻ & liên kết nguồn QBank/PDF/OSCE; thêm nút `+ Tạo thẻ Cloze` trong `Preview` của `CrossBookSearch` (`InlineClozeDrawer`, `non-CDS`, giữ duy nhất `1` nút `primary`, `Esc`/`cancel` đóng drawer trước).
- **Gợi ý Lưu đồ `OSCE` & Thẻ Thuốc `ISO 26825` / Công thức trong Ngăn `Liên kết học` PDF (`#535`):** Bổ sung bộ so khớp thuần `resourceMatcher.ts` (`0` gọi PDFium, `0` IPC mới — giữ nguyên `155` IPC) tái sử dụng `drugMatcher.ts` và từ khóa song ngữ cho `10` lưu đồ `OSCE` cùng `20` thang điểm/công thức; hiển thị phân khu `OSCE & Sổ tay liên quan (non-CDS)` trong `PdfStudyLinksDrawer` (kèm chấm màu `ISO 26825`, huy hiệu `High-Alert`, báo lỗi trung thực khi `resource_list` thất bại) và luồng `1` chạm `Quay lại Thư viện` giữ đúng `bookId` / `pageIndex` (tự khóa khi `Thi thử nghiêm ngặt`).

### Tối ưu & Sửa lỗi nhỏ
- **Tối ưu đường dẫn `count-only` cho `Hôm nay` & đóng `2` `Minor` hậu-review `#531` (`#533`):** Tách truy vấn đếm nhẹ trong `count_eligible_in_conn` (`crates/ash-core/src/studio.rs`, bỏ 3 `LEFT JOIN` sách/highlight, bỏ dựng `Vec<Row>` / chuỗi `evidence` và bỏ truy vấn `page.skipped`) giữ nguyên parity với `studio::report`; chuyển khôi phục focus `handbook-quick-recall-btn` sang `useEffect([quickRecallOpen])` tại `Resources.tsx` và bổ sung `target?.closest('dialog[open]')` cho phím `1`/`2` tại `QuickRecallStage.tsx`.

---

## [0.7.0] — 2027-01-01 ([Release v0.7.0](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.7.0-windows-x64.zip`) và Android (`ASH-0.7.0-android-arm64-v8a.apk`, `ASH-0.7.0-android-x86_64.apk`; app `0.7.0`, bốn crate nội bộ `0.1.0`, Android `versionCode 7000`, `154` lệnh IPC, `51` mục tích hợp `non-CDS`, tag `v0.7.0` tại `ed94221d`, giữ nguyên `SQLite Schema v1` và định dạng đồng bộ). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#517](https://github.com/nqquang1412/anesthesia-study-hub/issues/517)).

### Đã thay đổi & Bổ sung
- **Thư viện sách chuẩn Editorial `10/10`, đồng bộ `AppShell` & Logo Vigilance Beacon 2A (`#489`, `#491`):** Thiết kế lại Thư viện sách chuẩn Editorial (`Literata`, hairline `1fr`, 1 nút `primary`, Bottom Sheet `<dialog>` top-layer), đồng bộ thanh điều hướng `AppShell` ([#490](https://github.com/nqquang1412/anesthesia-study-hub/pull/490)) và cập nhật biểu tượng ứng dụng Glassmorphism **Vigilance Beacon 2A** trên Windows và Android Adaptive Icon ([#492](https://github.com/nqquang1412/anesthesia-study-hub/pull/492)).
- **Ôn thẻ đã có từ Kết quả Thi thử trong RAM (`#498`):** Bổ sung lệnh IPC `studio_exam_missed_cards_cram` cùng trình lật thẻ ôn cấp tốc ngay tại **Kết quả Thi thử** cho các câu sai và bỏ trống (giữ bộ lọc quay về, giữ trạng thái khi xoay tablet, bảo toàn lịch `FSRS-5` và không ghi xuống đĩa), kèm các bản sửa chống flaky Vitest song song trên Windows. [#498](https://github.com/nqquang1412/anesthesia-study-hub/pull/498)
- **Trình đọc PDF chuẩn `10/10`, ngăn ghi chú biên phải, vùng chạm `48 dp` & ổn định IME màn ngang tablet (`#493`, `#497`, `#486`):** Bọc vùng đọc/HUD trong `.pdf-reader-body` / `.pdf-reader-stage` (`container-type: inline-size`) để ở khung `>= 50rem` khung ghi chú highlight chuyển sang biên phải (`22.5rem`, giữ nguyên bản nháp khi xoay Dọc ↔ Ngang, đặt `scrollbar-gutter: stable` dự trữ rãnh cuộn chống co ngang khi mở bàn phím ảo), bổ sung `min-h-touch` cho nút chọn cột và ô zoom, hiển thị rõ nhãn **Xóa highlight**, nâng icon `16px`, giữ nền đặc `.annotation-footer` khi mở IME, chuyển bố cục kết quả máy tính Sổ tay sang `@container article (width >= 36rem)` kèm `display: contents` cho `.rs-calculator.ime-form > .rs-calc-inputs` / `.rs-calc-toolbar` ghim thanh nút `.rs-row.ime-actions` trên bàn phím ảo, chuẩn hóa toàn bộ `@container` / `spacing-mixed` / `min-height-48`, cập nhật tọa độ vuốt harness `android-ime.mjs` (kể cả cột phải `.rs-editor-rail` của `Editor` 2 cột) và gỡ `drawable-v24/ic_launcher_foreground.xml` mồ côi. [#486](https://github.com/nqquang1412/anesthesia-study-hub/issues/486) [#493](https://github.com/nqquang1412/anesthesia-study-hub/issues/493) [#500](https://github.com/nqquang1412/anesthesia-study-hub/pull/500) [#519](https://github.com/nqquang1412/anesthesia-study-hub/pull/519)
- **Vòng lặp Điểm yếu → FSRS-5 (`#494`, `#495`, `#496`):** Thêm lệnh IPC đếm thẻ theo lô `flashcard_counts_by_questions` (nâng tổng lên `154` lệnh IPC), hiển thị huy hiệu **Đã có N thẻ** và bộ lọc **Tất cả / Chưa có thẻ** trên **Điểm yếu** (`Studio`, tối đa `<= 50` câu/trang) và danh sách câu sai/bỏ trống (`MissedItems` trong `SubmittedSessionSummary` / `ExamResults`), tự cập nhật ngay sau khi lưu Cloze; bổ sung nút **Chọn 10 mục đầu** trong **Điểm yếu**, đồng thời nối nút **Xem câu hỏi nguồn** và **Xem PDF nguồn** trên tab **Thẻ** / màn **Ôn cấp tốc** thẻ (tự ẩn khi thiếu nguồn hoặc đang **Thi thử nghiêm ngặt**). [#494](https://github.com/nqquang1412/anesthesia-study-hub/issues/494) [#499](https://github.com/nqquang1412/anesthesia-study-hub/pull/499) [#501](https://github.com/nqquang1412/anesthesia-study-hub/pull/501)
- **Đồng bộ UI `10/10` cho Thiết lập phiên, Hôm nay & Thẻ ghi nhớ FSRS-5 (`#502`, `#503`, `#504`):** Mở khóa Thiết lập phiên 2 cột từ `@container study (width >= 50rem)`, tiêu đề serif, thanh đáy 1 hàng, vùng chạm `--control-min` / `min-h-touch` cho Thiết lập phiên và Hôm nay (`48 dp` trên tablet ngang); chuẩn hóa Thẻ ghi nhớ `FSRS-5` (`--deck-teal-dark`/`--deck-teal-light`, `Literata`, `max-width: 52rem`, `ash-paper-surface` cho các lá thẻ nền sau, chồng thẻ co giãn `flex`/`min-height`, giữ `touchAction: 'pan-y'`). Giảm nợ giao diện DS từ `84 → 65` site (dọn sạch `8` tệp CSS; lũy kế `98 → 65` site tính từ [#500](https://github.com/nqquang1412/anesthesia-study-hub/pull/500)). [#502](https://github.com/nqquang1412/anesthesia-study-hub/issues/502) [#505](https://github.com/nqquang1412/anesthesia-study-hub/pull/505) [#506](https://github.com/nqquang1412/anesthesia-study-hub/pull/506)
- **Tối ưu khởi động (`React.lazy < 500 kB`), lưu bền `BookFolioCache` & cứng hóa định vị trang PDF (`#507`, `#508`, `#509`):** Tách gói `React.lazy` cho `7` phân hệ lớn (gỡ phụ thuộc tĩnh `AppShell -> SettingsView`), hạ `App-*.js` từ `952,7 KiB` xuống `~251,3 KiB` (`257,3 kB`, `0` chunk `>= 500 kB`), dọn `4` mục Minor của `Studio` / `SubmittedSessionSummary` (`#496`) và cập nhật `docs/RUNBOOK.md`; đồng thời lưu bền `BookFolioCache` theo `(file_sha256, page_count)` vào tệp cache phụ `pdf_folio_cache.json` (tách khỏi `anesthesia.sqlite`, giữ nguyên `SQLite Schema v1` & `is_clean_first_install`), lọc chuỗi đơn điệu cho trang La Mã và hạ `approximate: true` khi sách đánh số lại từ `1` hoặc lặp số chương TOC. [#507](https://github.com/nqquang1412/anesthesia-study-hub/issues/507) [#511](https://github.com/nqquang1412/anesthesia-study-hub/pull/511) [#510](https://github.com/nqquang1412/anesthesia-study-hub/pull/510)
- **Độ bền ảnh tạm Android khi recreate & nối bước OSCE "Cần ôn" sang Flashcard (`#512`, `#513`, `#514`):** Bổ sung `StagedMediaSession` + `StagedMediaTempFiles` xóa ngay tệp stage và báo rõ khi Activity đóng/recreate giữa lúc chép ảnh nền trên Android (ngăn ghi blob thừa), dọn ảnh tạm mồ côi quá hạn trong `ash_data/tmp/` lúc mở app (chừa tuyệt đối `pending_restore*`, `backup_saf_*.zip`, `rescue_*`, `pre_restore_rollback_*`), sửa stale closure `imageRefs` và thêm cảnh báo trung thực cho chế độ **Chọn tệp ảnh** dự phòng trên Android trong `FlashcardEditorModal`; đồng thời nối bước **"Cần ôn"** trong tổng kết `OSCE Practice` sang nút **Tạo thẻ** (`>= 48 dp`, `min-h-touch`) mở `InlineClozeDrawer` (`sourceKind: "manual"`, `sourceRef: {}`, điền sẵn câu hỏi/đáp án/nguồn `non-CDS`, không gắn `source_ref.osce`). [#512](https://github.com/nqquang1412/anesthesia-study-hub/issues/512) [#516](https://github.com/nqquang1412/anesthesia-study-hub/pull/516) [#515](https://github.com/nqquang1412/anesthesia-study-hub/pull/515)

### Bảo trì, Tài liệu & Công cụ
- **Gia cố harness `PBACK` ROM ZTE/nubia & kiểm thử hồi quy bộ gõ `VNI` tầng web (`#458`):** Bổ sung `'ASH_QA_PBACK'` vào `markers` của `scripts/qa/android/android-evidence.mjs`, thêm `hasRealLogcatLines`, lọc `logcat -b main` theo `-T mark.since`, mở nhánh đối chiếu `EVENTS_ONLY` (`events + exit-info + DropBox`) cho cả pha `home` và `overlay`, và bổ sung bộ Vitest hồi quy chuỗi phím số `VNI` trên `5` ô trọng điểm tại `src/app/vniInputGuards.test.tsx`. [#458](https://github.com/nqquang1412/anesthesia-study-hub/issues/458) [#482](https://github.com/nqquang1412/anesthesia-study-hub/pull/482) [#483](https://github.com/nqquang1412/anesthesia-study-hub/pull/483)
- **Khôi phục khởi tạo 7 chuyên viên AI & Tài liệu cộng đồng (`#480`, `#484`, `#487`):** Gỡ tên tool MCP động khỏi YAML frontmatter `tools:` của cả `7` chuyên viên AI kèm parser/test allowlist ([#480](https://github.com/nqquang1412/anesthesia-study-hub/issues/480), [#481](https://github.com/nqquang1412/anesthesia-study-hub/pull/481)); thống nhất danh xưng `anesthesia-study-hub` ([#484](https://github.com/nqquang1412/anesthesia-study-hub/issues/484), [#485](https://github.com/nqquang1412/anesthesia-study-hub/pull/485)); thiết kế trang chủ GitHub Dark Studio cùng bộ tài liệu cộng đồng và sổ tay người học ([#487](https://github.com/nqquang1412/anesthesia-study-hub/issues/487), [#488](https://github.com/nqquang1412/anesthesia-study-hub/pull/488)).

### Hạn chế đã biết (`0.7.0`)
- **Kiểm thử thiết bị thật (`#486` và `#458` đều đã đóng):** Toàn bộ `88/88` ô `IME -AutoRotate` (`tabletP`/`tabletL` × `fs100`/`fs130`) đã đạt **`88/88 PASS` (`0` lỗi sản phẩm, `0` `NOT_TESTED`)** trực tiếp trên máy tính bảng thật **Red Magic Astra (`NP05J`, Android 16 · API 36)** sau [#519](https://github.com/nqquang1412/anesthesia-study-hub/pull/519) (đóng [#486](https://github.com/nqquang1412/anesthesia-study-hub/issues/486)), cùng `COLD-START` `PASS`, `IME-VI` Telex trên Gboard `4/5` ô `PASS` (`0` lỗi sản phẩm, `1` ô auto-tap `NOT_TESTED`) và nâng cấp đè bản chính thức `0.6.0 (6000) → 0.7.0 (7000)` thành công (`firstInstallTime` giữ nguyên, `0` crash). Riêng `PBACK` chạy `0` crash nhưng giữ nhãn `NOT_TESTED` tự động do ROM ZTE tắt `logd` (`persist.sys.ztelog.enable=0`), và bộ gõ `VNI` trên Laban Key (đã đạt `5/5 PASS` ở nền `0.6.0` tại [#458](https://github.com/nqquang1412/anesthesia-study-hub/issues/458)) chưa đo lại trên gói `0.7.0`.
- **Trợ năng:** Lượt đo `Axe-win` `36/36` & `Axe-avd` `36/36` đã `PASS` sau [#470](https://github.com/nqquang1412/anesthesia-study-hub/pull/470) trên nền `0.6.0` ([#458](https://github.com/nqquang1412/anesthesia-study-hub/issues/458)), nhưng chưa chạy lại sau loạt nâng cấp UI `10/10` (`#490`, `#500`, `#505`, `#506`, `#519`) và chưa chứng nhận tuân thủ toàn bộ WCAG; các mục Narrator/NVDA/EVKey/TalkBack chưa kiểm lại.
- **Chế độ chọn tệp ảnh dự phòng Android:** Nhánh `<input type="file">` (`Chọn tệp ảnh`) trong `FlashcardEditorModal` nay hiển thị cảnh báo trung thực trên Android, nhưng bản thân trình chọn tệp WebView vẫn không tự khôi phục nếu hệ thống tải lại màn hình khi hộp chọn đang mở (khuyến nghị ưu tiên nút **Chọn từ thư viện ảnh** / **Chụp ảnh mới** mặc định).
- **Hoàn tác:** Nâng cấp từ `0.6.0` lên `0.7.0` giữ nguyên `SQLite Schema v1` và cấu trúc `51` mục tích hợp (tệp cache phụ `data/db/pdf_folio_cache.json` trên Windows / `<filesDir>/ash_data/db/pdf_folio_cache.json` trên Android độc lập với `anesthesia.sqlite`). Khuyến nghị sao lưu `data/` hoặc xuất ZIP trước khi nâng cấp; Android không hỗ trợ hạ `versionCode` tại chỗ (`7000 → 6000`).

---

## [0.6.0] — 2026-12-30 ([Release v0.6.0](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.6.0))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.6.0-windows-x64.zip`) và Android (`ASH-0.6.0-android-arm64-v8a.apk`, `ASH-0.6.0-android-x86_64.apk`; app `0.6.0`, bốn crate nội bộ `0.1.0`, Android `versionCode 6000`, `152` lệnh IPC, tag `v0.6.0` tại `fc78dde5`, giữ nguyên `SQLite Schema v1` và định dạng đồng bộ). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#477](https://github.com/nqquang1412/anesthesia-study-hub/issues/477), nối tiếp [#459](https://github.com/nqquang1412/anesthesia-study-hub/issues/459)).

### Đã thay đổi & Bổ sung
- **Gỡ Tra nhanh:** [#386](https://github.com/nqquang1412/anesthesia-study-hub/pull/386) gỡ toàn bộ phân hệ Tra nhanh (chưa từng có trong bản đã phát hành `v0.5.2`, không ảnh hưởng dữ liệu người nâng cấp từ `v0.5.2`).
- **Tách OSCE & Sổ tay và mở rộng 51 mục học liệu tích hợp (`non-CDS`):** [#384](https://github.com/nqquang1412/anesthesia-study-hub/pull/384) và [#388](https://github.com/nqquang1412/anesthesia-study-hub/pull/388) tách OSCE và Sổ tay thành hai lối vào riêng trên thanh điều hướng, bổ sung `44` mục mới gồm `12` mục R2 (`6` OSCE + `6` Sổ tay) và `32` mục R3 (`20` thẻ thuốc mới và `12` máy tính học tập MDCalc), đồng thời nâng cấp trường ISO 26825 cho Propofol R1 (`r1/pro.json`), nâng tổng kho tích hợp ghim SHA-256 lên `51` mục (`7` R1 + `12` R2 + `32` R3; tổng `21` thẻ thuốc ISO 26825).
- **Ghim học liệu & tra thuốc trong Gia sư:** [#388](https://github.com/nqquang1412/anesthesia-study-hub/pull/388) thêm lệnh ghim `resource_pin` (lưu trên kênh `note` sẵn có, tự động sao lưu/đồng bộ); gợi ý thẻ thuốc trong Gia sư chỉ hiện sau khi trả lời và Thi nghiêm vẫn khóa tra cứu.
- **Trình soạn thảo học liệu & bàn phím Android:** [#449](https://github.com/nqquang1412/anesthesia-study-hub/issues/449) / [#451](https://github.com/nqquang1412/anesthesia-study-hub/pull/451) giữ hàng nút **Kiểm tra** và **Lưu và kích hoạt** ngay trên bàn phím Android kể cả lúc nhập tên ở đầu biểu mẫu.
- **Trợ năng:** [#446](https://github.com/nqquang1412/anesthesia-study-hub/issues/446) / [#447](https://github.com/nqquang1412/anesthesia-study-hub/pull/447) bổ sung tiêu đề cho trình đọc màn hình ở OSCE/Sổ tay và chuẩn hóa nhãn nút chi tiết bước OSCE; [#454](https://github.com/nqquang1412/anesthesia-study-hub/issues/454) / [#455](https://github.com/nqquang1412/anesthesia-study-hub/pull/455) gắn vai trò nhóm trợ năng cho lớp chữ/liên kết PDF và chú giải lưu đồ OSCE.

### Sửa lỗi
- **Trợ năng Bàn học (WCAG 2.5.3):** Chuẩn hóa `aria-label` nút phương án trả lời bắt đầu khớp chính xác chuỗi chữ hiển thị (`A <nội dung>`, `A Bạn chọn đúng <nội dung>`, `A Đáp án đúng <nội dung>`, `B Bạn đã chọn <nội dung> (chưa đúng)`) đồng thời giữ nguyên trạng thái gạch bỏ `(đã gạch bỏ)` và tách khoảng trắng DOM giữa nhãn/nội dung để vượt quy tắc `label-content-name-mismatch`. [#465](https://github.com/nqquang1412/anesthesia-study-hub/issues/465) [#470](https://github.com/nqquang1412/anesthesia-study-hub/pull/470)
- **Hộp thoại khôi phục dữ liệu:** Bổ sung đệm trên `var(--space-4)` cho `dialog.restore-preflight.overlay-fullscreen` (và giảm `max-height` tương ứng) để bù làm tròn subpixel trên màn hình Android mật độ cao (`440 dpi`) và giữ mép trên cách thanh trạng thái `>= 8 dp`. [#464](https://github.com/nqquang1412/anesthesia-study-hub/issues/464) [#469](https://github.com/nqquang1412/anesthesia-study-hub/pull/469)
- **QBank nhiều nguồn:** Gom nhất quán thống kê chuyên đề giữa nhiều nguồn trong `studio::report` và `insights::exam_report`, giữ câu thiếu dòng `qbank_lessons` trong `preview` / `studio`, và nối bộ lọc bài học theo cặp chuyên đề–bài `lessonKeys` từ giao diện **Thiết lập phiên học** xuống bộ lọc phiên (giữ tương thích ngược `lessonExternalIds` / preset cũ). [#463](https://github.com/nqquang1412/anesthesia-study-hub/issues/463) [#467](https://github.com/nqquang1412/anesthesia-study-hub/pull/467) [#468](https://github.com/nqquang1412/anesthesia-study-hub/pull/468)
- **Quay lại phiên Gia sư đang mở:** Quay lại **Bàn học** từ thanh điều hướng khi đang có phiên **Gia sư** dang dở (kể cả Luyện nháp RAM còn mở) nay xác minh trạng thái phiên và mở thẳng đúng câu đang làm thay vì rơi về màn **Thiết lập**. [#461](https://github.com/nqquang1412/anesthesia-study-hub/issues/461) [#466](https://github.com/nqquang1412/anesthesia-study-hub/pull/466)
- **Trải nghiệm & tài nguyên:** Việt hóa thông báo lỗi ([#341](https://github.com/nqquang1412/anesthesia-study-hub/pull/341)), giữ nháp thanh bên Tủ sách ([#342](https://github.com/nqquang1412/anesthesia-study-hub/pull/342)), chỉnh chi tiết LAST adrenaline ([#345](https://github.com/nqquang1412/anesthesia-study-hub/pull/345)).

### Bảo trì, Kiến trúc & Công cụ
- **Đại tu cấu trúc & kiểm soát phụ thuộc:** [Đại tu cấu trúc](./docs/plans/overhaul/README.md) tách `runtime/`, hàng đợi thẻ, lập [bản đồ theo màn hình](./docs/ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình), bật cổng `ASH Architecture`; cập nhật kịch bản kiểm thử QA Android cuộn tới nút đóng Sổ tay trên màn hình ngang ([#452](https://github.com/nqquang1412/anesthesia-study-hub/issues/452) / [#453](https://github.com/nqquang1412/anesthesia-study-hub/pull/453)).
- **An toàn hooks, vệ sinh thư mục & đồ thị kiến trúc:** Gia cố `PreToolUse` đa agent (Codex/RTK/Context Mode) và `.graphifyignore` ([#471](https://github.com/nqquang1412/anesthesia-study-hub/issues/471) / [#472](https://github.com/nqquang1412/anesthesia-study-hub/pull/472)); chuẩn hóa kỷ luật thư mục `3` vùng (`..\_ash-worktrees\`), chốt chặn chống đẻ worktree/QA tràn lan, thêm `scripts/manage-workspace-hygiene.ps1` và tự dọn `artifacts/qa-work/rm00-*` ([#473](https://github.com/nqquang1412/anesthesia-study-hub/issues/473) / [#475](https://github.com/nqquang1412/anesthesia-study-hub/pull/475)); bổ sung cầu nối đồ thị Graphify `152` IPC/SQLite, kỹ năng `ash-archify`, cổng CI tĩnh và phân quyền Subagents ([#474](https://github.com/nqquang1412/anesthesia-study-hub/issues/474) / [#476](https://github.com/nqquang1412/anesthesia-study-hub/pull/476)).

### Hạn chế đã biết (`0.6.0`)
- **Kiểm thử thiết bị thật còn thiếu (theo dõi tại [#458](https://github.com/nqquang1412/anesthesia-study-hub/issues/458)):** Back dự đoán (`PBACK`) trên Astra chưa kết luận (thiếu mốc logcat; AVD ngoài phạm vi harness), bộ gõ `VNI` máy thật và `83` ô IME còn lại trên Astra chưa thử (đã dừng thử Astra theo quyết định PO; giữ kết quả đạt `5/5` Editor và `5/5` Telex).
- **Trợ năng:** Mốc đo Axe trước [#470](https://github.com/nqquang1412/anesthesia-study-hub/pull/470) ghi nhận `33` mục `incomplete` (`27` ô `color-contrast` / `105` node gồm `69` lớp chọn chữ PDF trong suốt và `36` phần tử chữ hiển thị; `6` ô `label-content-name-mismatch` / `24` node ở đáp án). [#470](https://github.com/nqquang1412/anesthesia-study-hub/pull/470) đã sửa chuỗi `aria-label` phương án trả lời và xác minh qua Vitest, nhưng chưa chạy lại lượt Axe đủ 36 ô trên Windows/AVD, chưa chứng nhận tuân thủ toàn bộ WCAG (theo dõi tại [#458](https://github.com/nqquang1412/anesthesia-study-hub/issues/458)); các mục Narrator/NVDA/EVKey/TalkBack từ bản trước chưa kiểm lại.
- **Nền tảng Android & PDF (kế thừa từ `0.5.2`):** Nếu Android tải lại màn hình đúng lúc đang **chép** tệp/ảnh đã chọn, ứng dụng vẫn có thể im lặng và để lại một ảnh thừa; sách có số chương lặp ở lề hoặc đánh số trang lại từ 1 vẫn có thể mở sai trang mà không báo; mở trích dẫn Miller lần đầu trên máy ảo mất khoảng 3–4 giây.
- **Hoàn tác về `v0.5.2`:** Vì `0.6.0` nạp thêm `44` mục R2/R3 mới cùng các mục R1 cập nhật trường JSON mở rộng trên kênh `body` còn `v0.5.2` giữ `deny_unknown_fields`, hoàn tác trên Windows **bắt buộc** dùng bản sao `data/` hoặc bản sao lưu ZIP tạo **trước** khi nâng cấp — **không** mở thẳng kho đã nâng cấp bằng `v0.5.2`. Android không hỗ trợ hạ `versionCode` tại chỗ (`6000 → 5002`).

---

## [0.5.2] — 2026-12-26 ([Release v0.5.2](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.2))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.5.2-windows-x64.zip`) và Android (`ASH-0.5.2-android-arm64-v8a.apk`, `ASH-0.5.2-android-x86_64.apk`; app `0.5.2`, crates `0.1.0`, Android `versionCode 5002`, tag `v0.5.2` tại `603c8de6`). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#336](https://github.com/nqquang1412/anesthesia-study-hub/issues/336)).

### Sửa lỗi
- Trên Android, khi màn hình bị tải lại lúc bạn đang chọn tệp, chọn ảnh hay chụp ảnh, ứng dụng báo rõ để chọn lại và không ghi thêm ảnh thừa vào kho. [#324](https://github.com/nqquang1412/anesthesia-study-hub/issues/324) [#330](https://github.com/nqquang1412/anesthesia-study-hub/issues/330) [#331](https://github.com/nqquang1412/anesthesia-study-hub/pull/331) [#333](https://github.com/nqquang1412/anesthesia-study-hub/pull/333)
- Nút **Tìm trong Thư viện** trong Sổ tay mở đúng trang nguồn của **Cân nặng lý tưởng theo Devine** và **Apfel**. [#327](https://github.com/nqquang1412/anesthesia-study-hub/issues/327) [#334](https://github.com/nqquang1412/anesthesia-study-hub/pull/334)
- Khi không chắc số trang in của sách PDF, ứng dụng báo **Trang gần đúng** thay vì mở sai mà im lặng. [#332](https://github.com/nqquang1412/anesthesia-study-hub/issues/332) [#335](https://github.com/nqquang1412/anesthesia-study-hub/pull/335)

### Hạn chế đã biết
- Nếu Android tải lại màn hình đúng lúc đang **chép** tệp hay ảnh đã chọn, ứng dụng vẫn có thể im lặng và có thể còn một ảnh thừa; ảnh thừa cũ đã có trong kho chưa được tự dọn. Nút dự phòng **Chọn tệp ảnh** trong trình soạn thẻ vẫn im lặng khi Android tải lại màn hình.
- Sách có số chương lặp ở lề hoặc đánh số trang lại từ 1 vẫn có thể mở sai trang mà không báo; số trang La Mã dò ở lề sách luôn báo **Trang gần đúng** nhưng vẫn có thể sai trang.
- Mở trích dẫn Miller lần đầu trên máy ảo Android mất khoảng 3–4 giây; bản `0.5.2` chưa kiểm trên điện thoại thật (kể cả nâng cấp đè, khôi phục/xuất ZIP qua hộp chọn tệp hệ thống, đồng bộ Drive Android, giữ chữ khi lưu chậm [#129](https://github.com/nqquang1412/anesthesia-study-hub/issues/129), tay kéo che ảnh [#228](https://github.com/nqquang1412/anesthesia-study-hub/issues/228), TalkBack [#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)) và chưa kiểm nối lại nguồn thẻ với Drive thật ([#303](https://github.com/nqquang1412/anesthesia-study-hub/issues/303)).
- Trợ năng và bộ gõ: lời báo khi tự chấm có thể bị câu kế tiếp ngắt; chưa kiểm lời đọc và cây trợ năng UIA của Narrator sau [#288](https://github.com/nqquang1412/anesthesia-study-hub/issues/288), giọng đọc thật của NVDA và gõ EVKey từng ô ([#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)).

---

## [0.5.1] — 2026-12-25 ([Release v0.5.1](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.1))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.5.1-windows-x64.zip`) và Android (`ASH-0.5.1-android-arm64-v8a.apk`, `ASH-0.5.1-android-x86_64.apk`; app `0.5.1`, crates `0.1.0`, Android `versionCode 5001`, tag `v0.5.1` tại `1490b664`). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#325](https://github.com/nqquang1412/anesthesia-study-hub/issues/325)).

### Đọc PDF và Android
- Bấm trích dẫn sách trong câu hỏi và nút **Tìm trong Thư viện** ở OSCE, Thuốc, Công thức nay mở đúng trang in; khi không chắc thì báo **Trang gần đúng**, còn OSCE/Thuốc/Công thức có thể báo **Chưa khớp sách và trang trong kho**. Không phải nhập lại sách hay câu hỏi. [#320](https://github.com/nqquang1412/anesthesia-study-hub/issues/320) [#322](https://github.com/nqquang1412/anesthesia-study-hub/pull/322)
- Trên Android, mỗi khi hệ thống tạo lại màn hình lúc ứng dụng vẫn chạy, màn hình và khung WebView cũ được giải phóng để tránh tích tụ bộ nhớ, vẫn giữ đủ nút cho trình đọc màn hình, phím Back và bộ gõ tiếng Việt. [#124](https://github.com/nqquang1412/anesthesia-study-hub/issues/124)

### Hạn chế đã biết
- Nếu Android tạo lại màn hình đúng lúc bạn đang chọn tệp khôi phục, app về màn **Hôm nay** mà không báo và chưa khôi phục gì. Hãy chọn lại tệp. Dữ liệu hiện có không đổi. [#324](https://github.com/nqquang1412/anesthesia-study-hub/issues/324)
- Nút **Tìm trong Thư viện** của nguồn Miller ở mục **Cân nặng lý tưởng theo Devine** (Sổ tay) mở đầu chương 28 thay vì trang in 814. [#327](https://github.com/nqquang1412/anesthesia-study-hub/issues/327)
- Trên Android, mở trích dẫn sách Miller lần đầu khoảng 3 đến 4 giây trên máy ảo (mỗi ca đo một lần); bản `0.5.1` chưa kiểm trên điện thoại thật (kể cả nâng cấp đè và khôi phục ZIP qua hộp chọn tệp hệ thống).
- Chưa kiểm trên điện thoại thật hoặc Drive thật: đồng bộ Google Drive trên Android, xuất sao lưu qua hộp chọn tệp hệ thống trên Android, nối lại nguồn thẻ với Google Drive thật ([#303](https://github.com/nqquang1412/anesthesia-study-hub/issues/303)), giữ chữ khi lưu chậm ([#129](https://github.com/nqquang1412/anesthesia-study-hub/issues/129)) và tay kéo che ảnh ([#228](https://github.com/nqquang1412/anesthesia-study-hub/issues/228)).
- Trợ năng và bộ gõ: lời báo khi tự chấm có thể bị câu kế tiếp ngắt ([#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)); chưa kiểm lại TalkBack trên điện thoại thật ([#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)); chưa kiểm lời đọc và cây trợ năng UIA của Narrator sau [#288](https://github.com/nqquang1412/anesthesia-study-hub/issues/288), giọng đọc thật của NVDA và gõ EVKey từng ô ([#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)).

---

## [0.5.0] — 2026-12-25 ([Release v0.5.0](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.5.0))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.5.0-windows-x64.zip`) và Android (`ASH-0.5.0-android-arm64-v8a.apk`, `ASH-0.5.0-android-x86_64.apk`; app `0.5.0`, crates `0.1.0`, Android `versionCode 5000`, tag `v0.5.0` tại `b28da078`). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#318](https://github.com/nqquang1412/anesthesia-study-hub/issues/318)).

### Học và thi
- Màn **Thiết lập phiên học** gọn hơn với ba mục **Mẫu đề**, **Bộ lọc** và **Gần đây**, phần **Tùy chọn nâng cao** thu gọn mặc định; nút **Bắt đầu** ghim ở cuối trên màn hình hẹp và nằm ở cột phải trên màn hình rộng; bài thi thử quá hạn mở khóa tạo phiên mới. [#313](https://github.com/nqquang1412/anesthesia-study-hub/pull/313)
- Trên màn hình ngang thấp (khi cỡ chữ chưa phóng lớn), kết quả **Thi thử** xếp hai cột để thấy chuyên đề yếu nhất cạnh điểm thi ngay khung đầu. [#310](https://github.com/nqquang1412/anesthesia-study-hub/pull/310)
- Khi chấm lịch ôn liên tiếp cho từng câu, trạng thái lưu được tách riêng từng câu và không bị lần lưu trước ghi đè. [#307](https://github.com/nqquang1412/anesthesia-study-hub/pull/307)

### Thẻ ghi nhớ
- Giữ chữ bạn gõ thêm (kể cả khi đang ghép dấu) lúc hộp thoại tạo thẻ đang lưu chậm; thao tác tạo Cloze từ ghi chú giữ nguyên qua xoay máy. [#307](https://github.com/nqquang1412/anesthesia-study-hub/pull/307)
- Trong trình chỉnh sửa thẻ che ảnh, ảnh cắt không tràn khung, tay kéo góc dễ chạm hơn và không bị lệch khi kéo quá mép ảnh. [#309](https://github.com/nqquang1412/anesthesia-study-hub/pull/309)
- Đáp án Cloze chỉ gồm một âm tiết tiếng Việt không còn tự đưa vào danh sách thuật ngữ tra cứu, tránh gạch nhầm từ thông thường; vẫn giữ viết tắt có chữ hoa như `MAC`, `ACh`. [#306](https://github.com/nqquang1412/anesthesia-study-hub/pull/306)

### Đọc PDF
- Tab **Ghi chú** thêm bộ lọc **Chưa có thẻ** để tìm nhanh các đoạn đã tô chưa tạo thẻ, giữ tiêu điểm sau khi tạo Cloze, có nút **Thử lại** khi chưa tải được số thẻ; đổi sách thì thanh bên về tab **Mục lục**. [#315](https://github.com/nqquang1412/anesthesia-study-hub/pull/315)
- Khi chuyển giữa các kết quả tìm trong sách, trang tự cuộn để đoạn khớp nằm trong tầm nhìn và làm nổi bật đúng vị trí đang chọn, kể cả khi đổi cỡ khung đọc. [#308](https://github.com/nqquang1412/anesthesia-study-hub/pull/308)
- Giữ chữ bạn gõ thêm khi lưu chậm lúc sửa thông tin sách (ở Tủ sách và thanh bên) hoặc đặt nhãn dấu trang và ghi chú lề. [#307](https://github.com/nqquang1412/anesthesia-study-hub/pull/307)

### Windows
- Khi tệp tùy chọn giao diện bị hỏng, màn **Cài đặt** hiện cảnh báo kèm nút **Đặt lại tùy chọn giao diện** có hộp xác nhận để khôi phục mặc định và lưu lại ngay mà không cần mở lại ứng dụng; dữ liệu học được giữ nguyên. Bản lưu hỏng của tùy chọn giao diện và vị trí cửa sổ chỉ giữ tối đa 3 tệp gần nhất trong `data/`. [#311](https://github.com/nqquang1412/anesthesia-study-hub/pull/311) [#317](https://github.com/nqquang1412/anesthesia-study-hub/pull/317)

### An toàn dữ liệu và Drive
- Trên máy mới, nếu đồng bộ thẻ trước khi nhập bộ câu hỏi hoặc sách PDF, ứng dụng tự nối lại liên kết mở về câu hỏi hoặc đoạn tô gốc khi học liệu đó tới sau (kể cả khi nhận lại gói cũ hoặc tải lại từ Drive). [#305](https://github.com/nqquang1412/anesthesia-study-hub/pull/305)
- Sau khi khôi phục kho hoặc tải lại từ Drive, các thao tác lưu chậm và lệnh ghi ngầm còn sót từ kho cũ bị chặn để không ghi lẫn vào kho mới. [#312](https://github.com/nqquang1412/anesthesia-study-hub/pull/312) [#316](https://github.com/nqquang1412/anesthesia-study-hub/pull/316)

### Hạn chế đã biết
- Trích dẫn Miller có thể mở sai trang (hạn chế có từ trước). [#320](https://github.com/nqquang1412/anesthesia-study-hub/issues/320)
- Android có thể dùng thêm bộ nhớ mỗi lần hệ thống tạo lại màn hình khi ứng dụng vẫn chạy (chưa sửa trong bản này). [#124](https://github.com/nqquang1412/anesthesia-study-hub/issues/124)
- Trên máy ảo Android, sau khi vuốt chấm đôi khi phải chạm **Hiện đáp án** hai lần; không tái hiện được khi đo lại (0/36) và khi thử tay. [#295](https://github.com/nqquang1412/anesthesia-study-hub/issues/295)
- Nối lại liên kết nguồn thẻ khi đồng bộ [#303](https://github.com/nqquang1412/anesthesia-study-hub/issues/303) chưa kiểm với Google Drive thật; giữ chữ khi lưu chậm [#129](https://github.com/nqquang1412/anesthesia-study-hub/issues/129) và tay kéo vùng che ảnh [#228](https://github.com/nqquang1412/anesthesia-study-hub/issues/228) chưa kiểm trên điện thoại thật.
- Chưa kiểm ở `0.5.0`: đồng bộ Google Drive trên Android và xuất sao lưu qua hộp chọn tệp hệ thống; nâng cấp đè và khôi phục ZIP qua hộp chọn tệp hệ thống đã đạt trên máy ảo Android nhưng chưa kiểm trên điện thoại thật.
- Chưa kiểm lời đọc và cây trợ năng UIA của Narrator sau [#288](https://github.com/nqquang1412/anesthesia-study-hub/issues/288). Chưa đo giọng đọc thật của NVDA và kết quả gõ EVKey từng ô. Lời báo tự chấm có thể bị câu kế tiếp ngắt. [#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)
- Chưa kiểm lại TalkBack trên NP05J ở phần trắc nghiệm, thẻ ghi nhớ, ba tab Cài đặt, mục lục PDF, phiên Thi thử đang làm và tổng kết OSCE. [#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)

---

## [0.4.0] — 2026-12-24 ([Release v0.4.0](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.4.0))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.4.0-windows-x64.zip`) và Android (`ASH-0.4.0-android-arm64-v8a.apk`, `ASH-0.4.0-android-x86_64.apk`; app `0.4.0`, crates `0.1.0`, Android `versionCode 4000`, tag `v0.4.0` tại `75c65088`). Mã băm `SHA-256` xác minh và hướng dẫn nâng cấp đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release ([#297](https://github.com/nqquang1412/anesthesia-study-hub/issues/297)).

### Học và thi
- Từ **Hôm nay**, bạn có thể tiếp tục phiên đang làm. Kết quả **Thi thử** nêu chuyên đề yếu nhất nếu có chênh lệch và cho phép tạo phiên Gia sư từ các câu sai. [#209](https://github.com/nqquang1412/anesthesia-study-hub/pull/209) [#153](https://github.com/nqquang1412/anesthesia-study-hub/pull/153) [#170](https://github.com/nqquang1412/anesthesia-study-hub/pull/170)
- Khoảng ôn hiện trên bốn nút chấm khớp với lịch ôn thực tế, kèm dòng **Đã lưu** khi chấm thành công. [#122](https://github.com/nqquang1412/anesthesia-study-hub/pull/122) [#249](https://github.com/nqquang1412/anesthesia-study-hub/pull/249)

### Thẻ ghi nhớ
- Chọn **Tất cả bộ thẻ** để tìm trong cả kho. [#267](https://github.com/nqquang1412/anesthesia-study-hub/pull/267)
- Chỉ bản Windows có chế độ **Gọn** để chọn và xóa nhiều thẻ cùng lúc. Thẻ gắn với trạm OSCE chỉ xóa được cùng trạm. [#263](https://github.com/nqquang1412/anesthesia-study-hub/pull/263)
- Ở bố cục điện thoại Android, thao tác vuốt để chấm chỉ áp dụng cho thẻ chữ và thẻ Cloze đã hiện đáp án. [#249](https://github.com/nqquang1412/anesthesia-study-hub/pull/249)
- Bạn có thể lưu thẻ che ảnh cắt nguyên trang A4 và sẽ thấy lý do nếu ảnh vượt quá 5 MiB. [#292](https://github.com/nqquang1412/anesthesia-study-hub/pull/292)
- Nếu lưu điểm thẻ ảnh bị lỗi, bạn có thể chấm lại ngay. [#298](https://github.com/nqquang1412/anesthesia-study-hub/pull/298)
- Khi tạo thẻ từ lời giải, ứng dụng hỏi trước nếu đổi đoạn nguồn sẽ thay chữ bạn vừa sửa. Khi lưu bộ thẻ chậm, bạn vẫn giữ được phần gõ thêm. [#300](https://github.com/nqquang1412/anesthesia-study-hub/pull/300) [#301](https://github.com/nqquang1412/anesthesia-study-hub/pull/301)

### Đọc PDF
- Nhấn Enter ngay sau khi gõ từ khóa không còn báo nhầm 0 kết quả. Xoay máy vẫn giữ nháp ghi chú lề. Lần lưu trước không đóng ô đổi tên dấu trang bạn đang sửa. [#291](https://github.com/nqquang1412/anesthesia-study-hub/pull/291) [#276](https://github.com/nqquang1412/anesthesia-study-hub/pull/276) [#301](https://github.com/nqquang1412/anesthesia-study-hub/pull/301)

### OSCE và Sổ tay
- Khi luyện trạm, bạn thấy mình đang ở bước nào trong tổng số bước. Nếu có nhánh dài ngắn khác nhau, ứng dụng hiện số bước tối đa. Từ màn tổng kết, bạn có thể luyện lại hoặc đưa trạm chưa có lịch vào lịch ôn. [#274](https://github.com/nqquang1412/anesthesia-study-hub/pull/274)

### Giao diện và trợ năng
- Giao diện mới có thanh điều hướng ngang trên màn hình rộng, mục **Hôm nay** thay cho **Tổng quan**, bảng màu nhấn xanh mực và phông đọc có chân Literata. [#200](https://github.com/nqquang1412/anesthesia-study-hub/pull/200) [#201](https://github.com/nqquang1412/anesthesia-study-hub/pull/201) [#202](https://github.com/nqquang1412/anesthesia-study-hub/pull/202) [#212](https://github.com/nqquang1412/anesthesia-study-hub/pull/212)
- Khi dùng bàn phím, nhấn `F6` hoặc `Shift+F6` để chuyển vùng, `Ctrl+/` để xem phím tắt. Trình đọc màn hình nhận thêm thông báo khi mở phiên, tìm trong sách và tự chấm. [#278](https://github.com/nqquang1412/anesthesia-study-hub/pull/278) [#289](https://github.com/nqquang1412/anesthesia-study-hub/pull/289)

### Windows
- Chỉnh cỡ chữ giao diện từ 100% đến 200% trong **Cài đặt**. Cửa sổ nhớ vị trí và kích thước. [#258](https://github.com/nqquang1412/anesthesia-study-hub/pull/258) [#144](https://github.com/nqquang1412/anesthesia-study-hub/pull/144)
- Ứng dụng lưu hồ sơ WebView2 trong `data\webview` và chuyển các tùy chọn giao diện cũ hợp lệ một lần khi nâng cấp. [#142](https://github.com/nqquang1412/anesthesia-study-hub/pull/142)

### Android
- Nút **Back** lùi từng lớp, hỏi trước khi bỏ nháp và không còn làm ứng dụng văng khi thoát. [#125](https://github.com/nqquang1412/anesthesia-study-hub/pull/125) [#126](https://github.com/nqquang1412/anesthesia-study-hub/pull/126)
- Ô đang nhập và nút thao tác được đưa lên trên bàn phím. Bố cục thích ứng với màn hình ngang thấp và cỡ chữ hệ thống 200%. [#128](https://github.com/nqquang1412/anesthesia-study-hub/pull/128) [#259](https://github.com/nqquang1412/anesthesia-study-hub/pull/259)

### An toàn dữ liệu và Drive
- Xem bản sao lưu gần nhất và tên bản bảo hiểm sau khi khôi phục. Nếu Google yêu cầu đăng nhập lại, bạn có thể đăng nhập ngay khi đồng bộ đang tạm dừng. Ứng dụng vẫn chờ bạn chọn cách tiếp tục. [#251](https://github.com/nqquang1412/anesthesia-study-hub/pull/251) [#299](https://github.com/nqquang1412/anesthesia-study-hub/pull/299)

### Hạn chế đã biết
- Trên máy mới, đồng bộ thẻ trước khi nhập bộ câu hỏi hoặc sách PDF làm thẻ tạo từ câu hỏi hoặc đoạn tô mất liên kết mở về nguồn ở máy đó; nội dung thẻ, lịch ôn và máy gốc không bị ảnh hưởng. [#303](https://github.com/nqquang1412/anesthesia-study-hub/issues/303)
- Android có thể dùng thêm bộ nhớ mỗi lần hệ thống tạo lại màn hình khi ứng dụng vẫn chạy. [#124](https://github.com/nqquang1412/anesthesia-study-hub/issues/124)
- Trên máy ảo Android, sau khi vuốt chấm đôi khi phải chạm **Hiện đáp án** hai lần. Chưa thử bằng tay trên máy thật. [#295](https://github.com/nqquang1412/anesthesia-study-hub/issues/295)
- Hãy chờ lưu xong rồi gõ tiếp. Chữ gõ trong lúc chờ có thể mất khi sửa thông tin sách ở Tủ sách hoặc thanh bên, đặt nhãn dấu trang trong PDF hay tạo thẻ trong hộp thoại. [#129](https://github.com/nqquang1412/anesthesia-study-hub/issues/129)
- Chưa kiểm ở `0.4.0`: đồng bộ Google Drive trên Android, nâng cấp đè trên máy Android thật (NP05J là cài mới) và hộp chọn tệp của hệ thống khi sao lưu/khôi phục.
- Chưa kiểm lời đọc và cây trợ năng UIA của Narrator sau [#288](https://github.com/nqquang1412/anesthesia-study-hub/issues/288). Chưa đo giọng đọc thật của NVDA và kết quả gõ EVKey từng ô. Lời báo tự chấm có thể bị câu kế tiếp ngắt. [#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)
- Chưa kiểm lại TalkBack trên NP05J ở phần trắc nghiệm, thẻ ghi nhớ, ba tab Cài đặt, mục lục PDF, phiên Thi thử đang làm và tổng kết OSCE. [#273](https://github.com/nqquang1412/anesthesia-study-hub/issues/273)

---

## [0.3.0] — 2026-12-17 ([Release v0.3.0](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/releases/tag/v0.3.0))

- **Phạm vi phát hành:** Windows x64 Portable (`ASH-0.3.0-windows-x64.zip`) và Android (`ASH-0.3.0-android-arm64-v8a.apk`, `ASH-0.3.0-android-x86_64.apk`; app `0.3.0`, crates `0.1.0`, Android `versionCode 3000`). Mã băm `SHA-256` xác minh đính kèm tại `SHA256SUMS.txt` và `HUONG-DAN.md` của trang Release.

### Bảo toàn Dữ liệu & Khôi phục Toàn kho An toàn (Phase 1 Data Safety)
- **Preflight chỉ đọc 2 bước & xác nhận minh bạch:** Khôi phục toàn kho tách thành bước kiểm tra chỉ đọc (`backup_preflight_zip_dialog` / `backup_preflight_internal`) kèm đối chiếu dữ liệu hiện tại → bản sao lưu, kiểm dung lượng ổ đĩa còn trống, cảnh báo mất PDF khi nạp bản không kèm PDF, kiểm toàn vẹn `SQLite Schema v1` cùng `51` trigger bất biến và `SHA-256` toàn kho trước khi cho phép xác nhận (`backup_confirm_restore`, [PR #114](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/114), [Issue #113](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/issues/113)).
- **Bản bảo hiểm `pre_restore` & Retention tách riêng:** Tự động tạo và xác minh bản sao lưu bảo hiểm `pre_restore` trước khi ghi đè kho (kèm PDF khi kho đang có PDF mà bản nạp không có PDF), tách độc lập chính sách giữ bản cho 3 nhóm `Auto`, `Manual` và `PreRestore`.
- **Cứu hộ kho khóa (`Locked-Store Rescue`) & đồng bộ hóa khóa ghi:** Không tự tạo CSDL rỗng khi kho hiện hữu hỏng hoặc bị gián đoạn giữa lúc khôi phục; giữ nguyên hiện trường trong thư mục cứu hộ, cung cấp luồng cứu hộ về trạng thái khỏe mạnh, và khóa truy cập ghi đồng thời qua `StorageActivityGate` kèm ánh xạ lỗi tệp bị khóa sang `storage_busy`.
- **Sao lưu dung lượng lớn trên Android SAF:** Hỗ trợ chọn và khôi phục tệp sao lưu ZIP qua Android SAF lên tới `16 GiB`, tự động dọn vùng tạm khi hủy hoặc quay lại.

### Vòng lặp Ghi nhớ Sâu & Luồng Học tập Chủ động
- **QBank ↔ Flashcards ↔ PDF liền mạch:** Tạo thẻ ghi nhớ 1 chạm ngay trong lời giải QBank và hiển thị thẻ liên kết ([PR #65](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/65)); tô sáng PDF `5` màu và tạo Cloze trực tiếp trên sheet Android, Pill và tab Ghi chú ([PR #67](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/67)); giữ ngữ cảnh câu hỏi QBank cùng nút quay về khi mở PDF ([PR #69](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/69)).
- **Sửa sai sâu, OSCE & Nhập/Đồng bộ theo lô:** Nối Điểm yếu & tổng kết cuối phiên sang sửa sai sâu cùng Phiên nhanh `5–10` phút ([PR #73](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/73)); tách lịch ôn OSCE trên Tổng quan và tìm nhanh OSCE/Sổ tay trong `Ctrl+K` ([PR #75](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/75)); nhập nhiều PDF cùng lúc trên Windows và đồng bộ Google Drive theo lô có tiến trình ([PR #77](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/77)).

### Đại tu Giao diện Tablet (Red Magic Astra) & Trình đọc PDF
- **Trình đọc PDF chuyên sâu:** Đại tu chế độ đọc Full-Bleed, HUD Liquid Glass, thanh trượt Scrubber & chế độ nền OLED/trực đêm ([PR #96](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/96), [PR #99](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/99)), ngăn Mục lục Outline sạch và chạm đúp zoom ([PR #101](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/101)), Kệ sách Bảo tàng thuần bìa `3:4` kèm Dải Ghi chú gần nhất ([PR #107](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/107)), tối ưu PDF khung dọc & chế độ xem song song lưu đồ/rubric OSCE ([PR #109](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/109)).
- **Khung vỏ, Bàn học & Đồng nhất điều khiển:** Tinh gọn khung vỏ và Tổng quan trên tablet ([PR #90](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/90)), mở khóa Split View 2 cột ngang ([PR #91](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/91)), phân tầng lời giải QBank & thu gọn Tổng kết phiên 1 hàng ([PR #92](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/92)), thống nhất chuẩn Tab + Filter Chips toàn ứng dụng ([PR #103](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/103)), hoàn thiện safe-area/chạm thực tế trên Astra ([PR #105](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/105), [PR #111](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/111)).

### Cải tiến Ổn định & Tương tác (Các đợt trước `v0.3.0`)
- Thống nhất Gia sư, Thi thử, Thẻ ghi nhớ và khởi động sau khi `AppState` sẵn sàng để khôi phục đúng phiên thi ([PR #53](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/53), [PR #55](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/55), [PR #57](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/57), [PR #59](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/59), [PR #61](https://github.com/nqquanggmhs-boop/anesthesia-study-hub/pull/61)).
- Cài đặt → Học liệu: nếu bản QA riêng có gói GMHS đã xác minh, người học có thể nạp ngoại tuyến mà không cần chọn tệp. Không tự nạp hoặc ghi đè phiên bản đang dùng; vẫn có thể nhập tệp .zip thủ công ([Issue #50](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/50)).
- Gia sư trên điện thoại: với đề dài, bấm **Tới lựa chọn** để đến phương án đầu tiên hoặc quay lại phương án đã chọn mà không tự nộp bài ([Issue #42](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/42)).
- Thư viện Android: khi hủy chọn PDF, ứng dụng báo “Đã hủy chọn tệp.” thay vì hiện lỗi. Vẫn báo lỗi nếu không đọc được tệp ([Issue #37](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/37)).
- Cài đặt → Học liệu: nếu nhập thành công nhưng chưa tải được thống kê, giữ kết quả nhập và cho phép làm mới số liệu mà không nhập lại gói ([Issue #29](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/29)).
- Cài đặt → Chung: xem trước phông chữ và nền đọc ngay trên một câu tiếng Việt. Cài đặt, thanh bên và Ctrl+K dùng chung tên “Không chân” / “Có chân”; vẫn tìm được bằng Sans hoặc Serif ([Issue #31](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/31)).
- Ctrl+K: giữ đúng lệnh hoặc học liệu đã chọn khi kết quả về muộn hay đổi thứ tự. Nếu mục đó biến mất, Enter chờ chọn lại thay vì mở nhầm ([Issue #38](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/38)).
- Tủ sách PDF: khi quay lại từ trình đọc, giữ từ khóa, vị trí cuộn và tiêu điểm ở đúng ấn bản. Nếu không có kết quả, chọn **Xóa từ khóa** để xem lại toàn bộ tủ sách ([Issue #40](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/40)).
- Ôn thẻ Cloze: nhấn Enter khi nút **Mở câu hỏi nguồn** có tiêu điểm sẽ mở bản xem trước, không lật thẻ hay chấm điểm ([PR #6](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/6)).
- Tổng quan: biểu đồ 30 ngày giữ ngày đã chọn khi rời con trỏ khỏi biểu đồ hoặc làm mới, nếu ngày đó vẫn có dữ liệu ([PR #15](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/15), [Issue #8](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/8)).
- Trích dẫn PDF: giữ đúng trang và vị trí người học đang đọc khi các trang có kích thước khác nhau tải xong. Có thể dùng bàn phím cuộn trong khung trích dẫn ([Issue #46](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/46)).
- Đọc PDF trong Thư viện: nhấn Tab để tới vùng đọc có tên sách. Khi đóng thanh tìm, tiêu điểm trở về nút Tìm hoặc vùng đọc nếu nút nằm trong menu Thêm ([Issue #39](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/39)).
- Đọc PDF: khi sửa từ khóa, kết quả cũ biến mất ngay và các nút chuyển kết quả tạm khóa, kể cả khi đang dùng bộ gõ tiếng Việt ([PR #16](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/16), [Issue #9](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/9)).
- OSCE và Sổ tay: không thể mở kết quả cũ sau khi đổi bộ lọc. Bản nháp chỉ được khôi phục khi mở lại đúng mục và đúng phiên bản ([PR #19](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/19), [Issue #7](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/7)).
- Duyệt nhanh QBank: trong lúc chuyển câu, không thể trả lời câu cũ hoặc để lựa chọn và đáp án của câu cũ hiện ở câu mới ([PR #20](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/20), [Issue #14](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/14)).
- Gia sư và Duyệt nhanh: khi dùng Tab đến một phương án chưa chọn, nhấn Enter để chọn phương án đó, rồi nhấn Enter lần nữa để kiểm tra ([PR #21](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/21), [Issue #17](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/17)).
- Đọc PDF: hai nút chuyển kết quả đổi màu khi chưa thể bấm và trở lại màu bình thường khi có kết quả ([PR #22](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/pull/22), [Issue #18](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/18)).
- [Hướng dẫn bàn giao](./docs/HANDOFF.md) và [đặc tả sản phẩm](./docs/PRODUCT.md) nay trỏ đến Issues và PR của kho độc lập thay vì bảng công việc của kho gốc ([Issue #11](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues/11)).
- Tách liên kết quản lý công việc khỏi kho gốc và thêm [danh sách kiểm tra](./TODO.md) cho từng PR. Không thay đổi chức năng, dữ liệu hay phiên bản ứng dụng.

> Các mục kế tiếp là lịch sử kế thừa. Số PR, dự án, cấu hình GitHub và kết quả kiểm thử cũ không xác nhận trạng thái của kho thử nghiệm.

### Đã thêm / Chuẩn hóa (Quy trình, CI/CD, Bảo vệ Cục bộ & Tài liệu)
- Thiết lập nền tảng quản trị GitHub: bật `delete_branch_on_merge`, bộ `19` Labels tiếng Việt, Project `ASH RS — Development` của kho kế thừa (đã gỡ) (`6` cột), Milestone `#1` `Project Reorganization & Hardening` và bộ Issue/PR Templates trong `.github/` (PR #3 của kho kế thừa, đã gỡ).
- Thiết lập hệ thống `8` tài liệu sống (`README.md`, `CHANGELOG.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `RUNBOOK.md`, rút gọn `HANDOFF.md`) và chính sách quản lý QA artifacts mới (`/artifacts/` ngoài Git) (PR #5 của kho kế thừa, đã gỡ).
- Khắc phục nguyên nhân gốc lỗi `Vitest v5.1.2` trên Windows với `cwd` ổ đĩa thường bằng launcher [`scripts/run-vitest.mjs`](./scripts/run-vitest.mjs) giữ nguyên biến môi trường `CI` (PR #7 của kho kế thừa, đã gỡ).
- Thiết lập GitHub Actions CI tinh gọn (`changes`, `security` với `gitleaks`, `frontend` `CI=true`, `kotlin-android-bridge`, `rust-windows`), pin commit SHA hành động bên thứ ba và đối chiếu SHA-256 công cụ tải về (PR #9 của kho kế thừa, đã gỡ).
- Thiết lập Local Git Hooks (`.githooks/pre-commit`, `.githooks/pre-push`, `.gitattributes`, `scripts/manage-git-hooks.ps1`) chặn lộ bí mật, QA artifacts nặng và push trực tiếp vào `main` (PR #11 của kho kế thừa, đã gỡ).
- Chuẩn hóa điểm vào `AGENTS.md`, `3` conditional rules, `4` skills và Antigravity lifecycle hooks (`.agents/hooks.json` → `scripts/agent-hooks.mjs`), hoàn tất kiểm chứng & nạp backlog GitHub Issues (PR #13 của kho kế thừa, đã gỡ).

---

## [0.2.1] — 2026-12-14 (Release v0.2.1 trên kho kế thừa đã gỡ)

- **Tag:** `v0.2.1` (`8f29b2a4` → commit `d87642de`; mã ứng dụng `f60bdeb`, hồ sơ Wave 0–6 `733538b`; Android `versionCode 2001`).
- **Tài liệu kèm theo:** [Báo cáo kiểm chứng phát hành](./docs/benchmarks/2026-12-14-ui-v2.1-release.md) · [Hướng dẫn cài đặt & nâng cấp](./docs/guides/2026-12-14-ui-v2.1-0.2.1.md).

### Đã thay đổi (UI v2.1 · Wave 0–6)
- **Thiết lập phiên học:** Tách rõ hai nhóm **Mẫu đề** và **Bộ lọc**; giữ nguyên lựa chọn khi đổi nhóm và có lối quay lại chỉnh bộ lọc từ phần tóm tắt.
- **Cài đặt & Đồng bộ/Sao lưu:** Bốn nhóm cài đặt luôn hiển thị (hỗ trợ phím điều hướng tab và co gọn 2 cột trên khung hẹp); tách rõ **Drive**, **Gói ZIP** và **Sao lưu**; bổ sung hộp thoại xác nhận khôi phục dữ liệu và chặn đổi nhóm con khi đang xử lý.
- **Học, Đọc PDF & Thẻ ảnh:** Xác nhận trước khi nộp bài thi thử; đọc PDF ưu tiên trang hiện tại, giữ vị trí qua 20 kích thước khung nhìn; cải thiện chỉnh vùng che ảnh và lật/chấm thẻ trên màn hình nhỏ (`320–412 px`).
- **Điều hướng Android:** Giữ `4` tab chính và nút **Thêm** ngoài phiên học để mở OSCE & Sổ tay hoặc Cài đặt (nội dung tích hợp giữ nguyên bộ `R1`).

### Bằng chứng & Tài sản phát hành `v0.2.1`
- Đạt `SLICE4_VERIFY_PASS=True` (`215` Rust tests mặc định + `2` bài `ignored` chạy riêng, Clippy `0` warnings, `tsc`, Vitest `224/224`, Kotlin JUnit `9/9`, `11` tệp ngoại tuyến / `8` WOFF2).
- `ASH-0.2.1-android-arm64-v8a.apk` · `SHA-256`: `bb7107bf4078f69dea916cc408f5dcb3a429adcda0d9c9463e2be2cb0b9725eb`
- `ASH-0.2.1-android-x86_64.apk` · `SHA-256`: `5742d8537735b566312ed5c50b3763ad0a92896180f49e6ac181130d9bd7d9ea`
- `ASH-0.2.1-windows-x64.zip` · `SHA-256`: `4749e269cc8fa2a9917dbc67beec5d26e496ea8961828fc16510f06c4d712a9c`

---

## [0.2.0] — 2026-12-14 (Release v0.2.0 trên kho kế thừa đã gỡ)

- **Tag:** `v0.2.0` (`121df7f8` → commit `fd165ea`; mã ứng dụng `9b84ea3`; Android `versionCode 2000`; phát hành `2026-12-13T18:29:54Z` / `2026-12-14` giờ Việt Nam).
- **Tài liệu kèm theo:** [Biên bản sẵn sàng phát hành](./docs/benchmarks/2026-12-13-ui-v2-release-readiness.md) · [Hồ sơ học liệu R1](./docs/benchmarks/2026-12-13-ui-v2-content-review.md) · [Hướng dẫn cài đặt 0.2.0](./docs/guides/2026-12-14-ui-v2-0.2.0.md).

### Đã thêm & Cải tiến (UI v2 + Sau Wave 3 + Wave 4 + Gói học liệu R1)
- **Hệ thống giao diện UI v2 (`Wave 0`–`Wave 3`):** Giao diện sáng (*Ivory*), tối lai (*Hybrid*) và thuần tối (*Obsidian*), tìm nhanh `Ctrl+K`, thanh điều hướng mobile tối ưu ngón cái và màn hình Tổng quan / Thiết lập phiên mới.
- **Tính năng học tập chuyên sâu:** Bộ lọc QBank theo bài học và trạng thái *Đã thành thạo*, mục tiêu ôn theo thiết bị, **Luyện nháp** Tutor/Exam (`query_only` không sửa FSRS), phân tích điểm yếu (*Weak-Spot*, *Leeches*, *Cram Mode*, `exam_item_insights`).
- **Tìm xuyên giáo trình & Thẻ ảnh:** Lập chỉ mục `Cross-Book FTS5` trên `pdf_search_cache.sqlite`, tạo và chỉnh vùng che ảnh trực tiếp từ trang PDF (*Image Occlusion*).
- **OSCE & Sổ tay (`R1`):** Tích hợp `7` mục chuẩn hóa theo allowlist SHA-256 (`pack.rs`): `4` lưu đồ OSCE (`LAST`, `MH`, `DAS`, `RCUK`) và `3` mục Sổ tay (`IBW Devine`, `Apfel`, thẻ thuốc `Propofol`), kèm trình soạn thảo cá nhân và đồng bộ kênh Drive `study_resources`.
- **Gia cố đồng bộ & nền tảng (`Chặng 1`):** Hỗ trợ streaming sách Google Drive tới `2 GiB`, sửa `updated_ms` tránh ghi đè metadata sách, nhập nhiều PDF qua Android SAF, `Intent.ACTION_VIEW` mở link ngoài trên Android, tối ưu sao lưu (`bufwriter`/`buffer reuse`) và hoàn tất kiểm chứng trên máy thật Xiaomi `fc1221ce` + Google Drive hai chiều thật.

---

## [0.1.0] — 2026-12-11 (Release v0.1.0 trên kho kế thừa đã gỡ)

- **Tag:** `v0.1.0` (`a167934d` → commit `1985d2c`).
- **Tài liệu kèm theo:** [Báo cáo Slice 4](./docs/benchmarks/slice-4-gate-report.md) · [Báo cáo Chặng 1 v1.0.x](./docs/benchmarks/v1.0.x-hardening-gate-report.md).

### Khởi tạo Nền tảng (`Slice 0` → `Slice 4` + 7 commits thực chiến)
- Toàn bộ kiến trúc lõi thuần Rust + Tauri v2: `SQLite Schema v1` (`user_version = 1`), trình nhập gói `GMHS v1`, dựng SVG nội tuyến `resvg` + `Arimo`, trình đọc `PDFium` qua `ashpdf://` với lớp chữ chọn được và highlight nhiều dòng, chỉ mục thuật ngữ `aho-corasick`, FSRS-5, QBank Tutor/Exam, Cloze Flashcards, Dashboard phân tích, Sao lưu tự động 7 ngày và Đồng bộ 2 lớp (Local ZIP + Google Drive).
- Tách gói Windows x64 (`setup.exe`/`.msi` ở `v0.1.0` và bản Portable `Wave 0`) cùng APK Android `arm64-v8a` căn chỉnh ELF `16 KiB`.

### Mốc đối chiếu nhị phân Wave 0 (lịch sử hoàn tác trước UI v2)
*(Bảo toàn từ `docs/HANDOFF.md` gốc cho [biên bản hoàn tác 0.2.0](./docs/benchmarks/2026-12-13-ui-v2-release-readiness.md#trình-tự-phân-phối-và-hoàn-tác).)*

| Tệp Wave 0 | Dung lượng (byte) | SHA-256 |
| :--- | ---: | :--- |
| `dist-portable\AnesthesiaStudyHub\ash-app.exe` | `11.498.496` | `fed2204161776262329e04155f14ec6e2f5584edc2986507422bb742fa2eaefe` |
| `app-arm64-release.apk` | `21.525.503` | `38b923229ade5106b38a56489bfe7f9447ab92b10dfdc94867a659462b3377b5` |
| `app-x86_64-release.apk` | `23.259.393` | `88e68ff33a078e2902f374e52be15ab60378259e26c21b7fb7f88330262e00f8` |
