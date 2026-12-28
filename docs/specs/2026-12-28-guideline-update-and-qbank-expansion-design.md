# Đặc tả Thiết kế — Khôi phục & Cập nhật Guideline (`2023–2026`) và Mở rộng `QBank` từ Kho Học liệu Cá nhân

> [!IMPORTANT]
> **Trạng thái:** **Chờ Chủ dự án (`nqquang1412`) phê duyệt Thiết kế (Cổng 1 & Cổng 2 — Bổ sung học liệu y khoa)** theo quy trình `superpowers:brainstorming` và [TEAM_CHARTER.md](file:///d:/Dev/anesthesia-study-hub/docs/team/TEAM_CHARTER.md). Sau khi được duyệt, đặc tả này sẽ được lưu chính thức tại `docs/specs/2026-12-28-guideline-update-and-qbank-expansion-design.md` trên nhánh làm việc tách sạch từ `origin/main` (không ghi trực tiếp lên `main`).

---

## 1. Mục đích, Động lực & Quy mô Công việc (`Intent, Why & Sizing`)

### 1.1 Động lực thực tế
1. **Lấp khoảng trống Guideline & Khuyến cáo từ workspace cũ:** Trong bản sao lưu workspace cũ (`GMHS-QBANK`), [SOURCE_MAP.md](file:///D:/BACKUPS/GMHS-QBANK/git-cleanup-20261129-003617/governance-and-academic/knowledge-base/SOURCE_MAP.md) đã ánh xạ `13` học phần · `98` bài giảng với **`42` tệp Guideline quốc tế**, nhưng cây thư mục `01_guidelines/*.md` đã commit gốc không nằm trong gói snapshot dọn Git. Trong khi đó, trên nhánh `origin/main` mới nhất của `anesthesia-study-hub` (`4627b5c` cùng chuỗi PR `#375–#377`), phân hệ **Tra nhanh** (`crates/ash-core/src/resources/quick/`) đã hoàn thiện `43` mục `Thuốc` · `Công thức/Thang điểm` · `Lưu đồ` có đối chiếu dòng PDF trực tiếp, nhưng **chưa có kiểu nội dung Tóm tắt Guideline & Khuyến cáo lâm sàng (`2023–2026`)**, và phần **OSCE & Sổ tay tương tác có lịch ôn `FSRS-5`** ([pack.rs](file:///d:/Dev/anesthesia-study-hub/crates/ash-core/src/resources/pack.rs)) vẫn mới dừng ở `7` mục `R1` từ bản `v0.2.0`.
2. **Khai thác kho tài liệu đồ sộ `D:\HOC` để mở rộng `QBank`:** Kho học liệu cục bộ ([HUONG_DAN_TIM_TAI_LIEU.md](file:///D:/HOC/HUONG_DAN_TIM_TAI_LIEU.md)) hiện có `20` bộ đề thi/sách Board Review/gói thẻ trong `D:\HOC\03_ON_THI_TOT_NGHIEP` và `321` đầu sách (gồm `30` sách cốt lõi quốc tế) trong `D:\HOC\01_SACH`, chưa được chuyển hóa thành câu hỏi chuẩn `GMHS_MASTER_QBANK_PACKAGE_V1` (`.zip`) để luyện trên `Red Magic Astra` và Windows.

### 1.2 Quy mô & Thứ tự Triển khai (`Project Sizing & Sequencing`)
Đây là một **Dự án lớn (`Project`)** gồm **2 Chặng độc lập nhưng nối tiếp nhân quả**:
- **Chặng 1 (Trong ứng dụng `anesthesia-study-hub` + Kho nguồn chuẩn):** Khôi phục, biên soạn mới và cập nhật danh mục Guideline GMHS lên bản mới nhất (`2023–2026`); mở rộng **Tra nhanh** thêm nhóm **`Khuyến cáo` (`Content::Guideline`)** và nâng cấp **OSCE & Sổ tay tương tác lên gói `R2`** (thêm các lưu đồ cấp cứu, thang điểm, công thức mới có lịch ôn `FSRS-5`).
- **Chặng 2 (Workspace học liệu độc lập ngoài repo app — `D:\Dev\ash-content-factory`):** Dùng chính bộ Guideline `2023–2026` vừa khóa ở Chặng 1 kết hợp `D:\HOC\03_ON_THI_TOT_NGHIEP` và `30` sách cốt lõi trong `D:\HOC\01_SACH` để chuyển đổi đề thi sẵn có, biên soạn vignette lâm sàng chuẩn NBME/CK1, lọc chống trùng với `6.744` câu cũ, kiểm định đa tầng và xuất gói `.zip` `GMHS_MASTER_QBANK_PACKAGE_V1` thuộc **Catalog mở rộng độc lập** (`gmhs-expansion-2026`) nạp an toàn vào `data/`.

> [!TIP]
> **Vì sao đi Chặng 1 trước Chặng 2:** Khóa xong bộ chuẩn Guideline `2023–2026` trước giúp (1) làm nguồn tham chiếu chính xác để soạn các câu hỏi vignette mới, và (2) tự động phát hiện các câu hỏi trong đề thi cũ (`03_ON_THI_TOT_NGHIEP`) có đáp án đã lỗi thời theo khuyến cáo mới (ví dụ nhịn ăn, GLP-1RA, hóa giải giãn cơ định lượng, chống đông gây tê trục, truyền tiểu cầu AABB 2025, ACLS 2025).

```mermaid
flowchart LR
    SM["SOURCE_MAP.md (42 Guidelines)"] --> G1["Chặng 1A: Chuẩn hóa & Cập nhật Guideline 2023-2026"]
    HOC1["D:\HOC (Sách cốt lõi & Ấn bản PDF)"] --> G1
    G1 --> APP1["Chặng 1B: Tra nhanh (Tab Khuyến cáo) + OSCE & Sổ tay R2 (FSRS-5)"]
    G1 --> P2["Chặng 2A: Pipeline D:\Dev\ash-content-factory"]
    HOC2["D:\HOC\03_ON_THI_TOT_NGHIEP (20 tệp đề/Review/APKG)"] --> P2
    SEED["gmhs-master-v2.0 (6.744 câu gốc - Chống trùng)"] --> P2
    P2 --> PILOT["Lô Pilot (~60-100 câu) + Báo cáo Duyệt mẫu"]
    PILOT --> ZIP["Gói gmhs-expansion-2026.zip (Chuẩn GMHS v1)"]
    ZIP --> SYNC["Nhập .zip trên cả Windows & Red Magic Astra -> Đồng bộ tiến độ FSRS-5 qua Drive"]
```

---

## 2. Mục tiêu (`Goals`), Ngoài phạm vi (`Non-Goals`) & Điều tránh (`Anti-Goals`)

### 2.1 Mục tiêu (`Goals`)
1. **Khôi phục & hiện đại hóa bộ Guideline GMHS:** Tái lập đầy đủ các chủ đề từ `42` tệp tham chiếu trong `SOURCE_MAP.md`, gom nhóm các bản cũ–mới cùng chủ đề (ví dụ `DAS 2015` → `DAS 2025`, `ESAIC/ESRA 2022` + `ASRA 2025`, `ESPEN 2021` → `ESPEN 2025`, `BTF 2017/2020`, `AABB 2023/2025`, `AHA 2025 ACLS`) thành các hồ sơ khuyến cáo cập nhật nhất tính đến `2026`.
2. **Tra cứu nhanh & Ôn tập sâu trên Tablet/Desktop:**
   - Đọc tóm tắt Guideline có cấu trúc ngay trong **Tra nhanh** (`Điểm cập nhật mới` · `Bảng khuyến cáo & mức bằng chứng` · `Ngưỡng / mốc dừng thuốc / liều học thuật` · `Bẫy lâm sàng` · `Nguồn & đối chiếu PDF`).
   - Bổ sung nhóm lưu đồ cấp cứu, thang điểm và công thức tương tác mới vào **OSCE & Sổ tay (`R2`)** để luyện nhớ từng bước có đồng hồ, luyện tính bài tập giả định và đưa vào hàng đợi **`FSRS-5`**.
3. **Mở rộng `QBank` quy mô lớn, có kiểm chứng nguồn:**
   - Chuyển đổi sạch các đề trắc nghiệm sẵn có (`DOCX`, `PDF` có lớp chữ, `.apkg`) trong `D:\HOC\03_ON_THI_TOT_NGHIEP` sang schema `GMHS v1`.
   - Biên soạn mới các câu hỏi ca lâm sàng (`vignette`) bám sát điểm mới Guideline `2023–2026` và `30` sách cốt lõi quốc tế (`Miller 10`, `Morgan & Mikhail 7`, `MGH 10`, `Oxford 5`, `Marino`, `Stanford`...), kèm giải thích từng phương án, `keyInfoPhrases` (manh mối `H`) và `reference_source` nhảy thẳng tới trang PDF trong Thư viện.
4. **Bảo toàn tuyệt đối dữ liệu đang học:** Giữ nguyên `100%` `6.741` câu hỏi hiện có, lịch ôn `FSRS-5`, highlight PDF và `SQLite Schema v1` (`user_version = 1`).

### 2.2 Ngoài phạm vi đợt này (`Non-Goals`)
- Không tự động sửa đổi hay ghi đè nội dung `6.741` câu hỏi thuộc catalog gốc đang cài trong `data/db/anesthesia.sqlite` (câu mới đi theo catalog mở rộng riêng; nếu phát hiện chủ đề có ngưỡng mới theo Guideline `2024–2026`, tạo câu vignette mới đối chiếu rõ điểm thay đổi).
- Không OCR hàng loạt các tệp PDF scan ảnh thô chưa có lớp chữ (tận dụng các bản `[OCR]` sẵn có trong `D:\HOC`).
- Không trích xuất bất kỳ tệp nào trong `D:\HOC\05_TAI_LIEU_KHAC\Ho_so_ca_lam_sang` để bảo đảm tuyệt đối `Zero-PHI`.
- Không thay đổi giao diện đang được tinh chỉnh trong `3` PR mở `#375`, `#376`, `#377` trước khi chuỗi PR đó hoàn tất/chốt hướng xử lý.

### 2.3 Điều tránh tuyệt đối (`Anti-Goals`)
- **Không bịa đặt số liệu y khoa, liều lượng, mức khuyến cáo hay số trang sách:** Mọi con số, mốc dừng thuốc và trích dẫn trang phải truy ngược được về văn bản nguồn đã xác minh.
- **Không đưa sách PDF, đề thi DOCX/APKG hay gói QBank mở rộng vào kho Git `nqquang1412/anesthesia-study-hub`:** Giữ kho ứng dụng sạch bản quyền và dưới ngưỡng dung lượng APK ARM64 `<= 24 MiB`.
- **Không phá vỡ `non-CDS` hoặc an toàn `Exam`:** Mọi màn đọc Guideline / OSCE / Sổ tay phải giữ nguyên banner *"Phục vụ học tập, không thay thế phác đồ lâm sàng"* và bị chặn hoàn toàn (`exam_active`) khi đang thi.

---

## 3. Ràng buộc Hệ thống & Phối hợp Nhánh Hiện hành (`Constraints`)

1. **Đồng bộ với `origin/main` và `3` PR đang mở (`#375`, `#376`, `#377`):**
   - Cây làm việc cục bộ `d:\Dev\anesthesia-study-hub` hiện đứng ở `fbcc420` (chậm hơn `origin/main` `4627b5c` `42` commits) và có `35` tệp sinh tự động đang dirty. Trước khi tách nhánh thực thi Chặng 1, phải làm sạch/cô lập working tree an toàn (hoặc dùng `git worktree` mới tách thẳng từ `origin/main` mới nhất sau khi chốt/gộp `#375–#377`) để tránh xung đột trên `src/features/resources/quick/*`.
2. **6 Bất biến Kiến trúc ([AGENTS.md §3](file:///d:/Dev/anesthesia-study-hub/AGENTS.md)):**
   - `Zero-Secret Exposure` · Ranh giới `data/` ngoài Git · `SQLite Schema v1` (`user_version = 1`) · `non-CDS` + `Zero-PHI` + `100%` Offline (`0` CDN) · An toàn bộ gõ `Telex`/`VNI` (`isComposing || keyCode === 229`) · Chính sách QA Artifacts ngoài Git (`/artifacts/` + quét `gitleaks`).
3. **Ngân sách CI (`\$12/tháng` GitHub Free Private) & Review Độc lập:**
   - Gom nhóm thay đổi hợp lý theo từng Issue/PR rõ gọn (`1–3` Issue cho phần code Chặng 1), kiểm chứng cục bộ xanh `100%` trên Windows PowerShell 5.1 trước khi đẩy nhánh và thực hiện review độc lập qua `ash-reviewer` đúng quy trình [OPERATIONS.md](file:///d:/Dev/anesthesia-study-hub/docs/team/OPERATIONS.md).

---

## 4. Các Phương án Đã Cân nhắc & Lý do Chọn (`Approaches`)

### 4.1 Cho phần Guideline & `OSCE/Sổ tay` trong ứng dụng (Chặng 1)

| Phương án | Mô tả | Đánh đổi | Kết luận |
| :--- | :--- | :--- | :---: |
| **1A. Mở rộng trực tiếp `Tra nhanh` (`quick/v1` thêm `Content::Guideline`) + Nâng gói tương tác `pack.rs` lên `R2`** | Tích hợp tab **`Khuyến cáo`** ngay vào kiến trúc **Tra nhanh** vừa xây trên `origin/main` (`quick_v1.zip`, hỗ trợ sẵn `Anchor` đối chiếu PDF `QuickSourcePane`, tìm không dấu, `Ctrl+K`), đồng thời bổ sung các trạm OSCE / thang điểm / công thức mới vào `pack.rs` (`R2`) để luyện tương tác + gắn lịch `FSRS-5` và nối cầu `R1Reference` giữa hai bên. | Cần mở rộng enum `Content` trong `quick/model.rs`, UI `QuickArticle.tsx` và danh sách băm SHA-256; đổi lại tận dụng `100%` hạ tầng đối chiếu PDF vừa hoàn thiện, giữ nguyên `Schema v1`, `0` rủi ro lệch đồng bộ Drive và chỉ tăng `~150–250 KB` nén trong APK. | **CHỌN** |
| **1B. Đưa `kind = "guideline"` vào bảng động `study_resource_revisions` (kênh đồng bộ Drive)** | Lưu toàn bộ văn bản Guideline dài vào SQLite và đồng bộ qua `ASH_STUDY_RESOURCES_V1`. | Làm phình DB/lô đồng bộ Drive, không tận dụng được khung đối chiếu vùng chữ PDF (`Anchor.pages.rects`) sẵn có của `Tra nhanh`, và đòi hỏi sửa logic merge xung đột trên `ash-sync`. | Loại |
| **1C. Xuất Guideline ra tệp PDF tĩnh nạp vào `Thư viện PDF`** | Không sửa code Rust/React, đọc như sách PDF thông thường. | Mất bố cục thẻ cấu trúc (Điểm mới / Mức khuyến cáo / Ngưỡng-Liều) trên màn hình dọc của tablet/điện thoại và không nối trực tiếp sang trạm luyện `FSRS-5`. | Loại |

### 4.2 Cho phần Pipeline & Gói `QBank` mở rộng (Chặng 2)

| Phương án | Mô tả | Đánh đổi | Kết luận |
| :--- | :--- | :--- | :---: |
| **2A. Workspace Pipeline độc lập ngoài repo (`D:\Dev\ash-content-factory`) + Xuất Catalog mở rộng độc lập (`catalog_external_id = "gmhs-expansion-2026"`)** | Toàn bộ công cụ trích xuất, kho Markdown Guideline nguồn, đề thi thô và bộ kiểm định đặt ngoài repo app. Xuất gói `.zip` chuẩn `GMHS_MASTER_QBANK_PACKAGE_V1` với `catalog_external_id` riêng để nạp song song vào `data/` nhờ thiết kế đa nguồn của bảng `qbank_sources` ([importer.rs](file:///d:/Dev/anesthesia-study-hub/crates/ash-core/src/qbank/importer.rs)). | Người dùng có `2` gói ZIP học liệu riêng (gói gốc `6.741` câu + gói mở rộng `gmhs-expansion-2026` tăng dần `catalog_version = 1, 2, 3...`), đổi lại **an toàn tuyệt đối (`0%` rủi ro `EditionConflict` hay chạm lịch `FSRS-5` của `6.741` câu cũ)** và tách sạch tài liệu bản quyền khỏi Git. | **CHỌN** |
| **2B. Gộp câu mới trực tiếp vào tệp seed `gmhs-master-v2.0.json.gz` thành 1 catalog tổng duy nhất** | Sinh bản `catalog_version` tiếp theo đè lên catalog gốc. | Rủi ro cao gặp `EditionConflict` nếu `catalog_external_id` / `declared_scope` / chuỗi `revisions_index` của gói đang cài trong `data/db/anesthesia.sqlite` khác với bản backup `29/11/2026`. | Loại |

---

## 5. Phân định Quyết định của Chủ dự án & Quyết định Kỹ thuật Đề xuất

### 5.1 Các yêu cầu do Chủ dự án đã chốt
- Dùng danh mục `42` Guideline trong `SOURCE_MAP.md` làm khung chuẩn, biên soạn lại và cập nhật lên phiên bản mới (`2023–2026`) từ nguồn chính thức + kho `D:\HOC`.
- Ưu tiên mở rộng `QBank` từ `3` nguồn: (1) Đề thi & sách Board Review trong `D:\HOC\03_ON_THI_TOT_NGHIEP`, (2) Tình huống lâm sàng (`vignette`) theo điểm mới Guideline `2023–2026`, và (3) `30` sách cốt lõi quốc tế trong `D:\HOC\01_SACH`.
- Kết hợp cả chuyển đổi đề trắc nghiệm sẵn có lẫn soạn mới vignette chuẩn NBME/CK1 (có giải thích chi tiết, manh mối `H` `keyInfoPhrases`, trích dẫn nhảy trang PDF) qua pipeline có kiểm định ngoài app, xuất `.zip` chuẩn `GMHS v1`.
- Hỗ trợ đồng thời việc mở rộng `OSCE & Sổ tay` có lịch ôn `FSRS-5` và chế độ đọc Tóm tắt Guideline & Khuyến cáo có cấu trúc ngoại tuyến.
- Giao cho AI chọn phương án kiến trúc & thứ tự thực thi tối ưu nhất và báo cáo rõ ràng.

### 5.2 Các quyết định kỹ thuật đề xuất *(Lựa chọn của Tổng Quản/Kỹ sư — Chủ dự án có thể yêu cầu đổi bất kỳ mục nào)*
1. **`[Quyết định kỹ thuật đề xuất #1]` Đặt chế độ đọc Tóm tắt Guideline vào `Tra nhanh` (`Content::Guideline`, tab `Khuyến cáo` thứ 4 cạnh `Thuốc` · `Công thức` · `Lưu đồ`):** Tận dụng trọn vẹn khung đọc song song `QuickArticle` + `QuickSourcePane` trên `origin/main` để bấm mở ngay đoạn sách PDF đối chiếu (`Miller 10`, `Morgan 7`, `MGH 10`, `Oxford 5`) mà không phải xây một trình đọc trùng lặp.
2. **`[Quyết định kỹ thuật đề xuất #2]` Hợp nhất `42` tệp tham chiếu của `SOURCE_MAP.md` thành `28` Hồ sơ Khuyến cáo Chuẩn hóa (`2020–2026`, không giữ bản lỗi thời đứng rời):** Các cặp bản cũ–mới cùng chủ đề (ví dụ `DAS 2015` + `DAS 2025`, `ASRA 2018` + `ASRA 2020`, `BTF 2017` + `BTF 2020`, `ESPEN 2021` + `ESPEN 2025`, `ESAIC/ESRA 2022` + `ASRA 2025`) được gom vào hồ sơ hiện hành mới nhất kèm mục **`Điểm thay đổi so với bản trước`** để phục vụ câu hỏi bẫy trong thi CK1/Board.
3. **`[Quyết định kỹ thuật đề xuất #3]` Mở rộng gói tương tác `pack.rs` lên `R2` (`+12` mục tương tác mới = tổng `19` mục tích hợp) mà KHÔNG sửa ngữ pháp `calculate.rs` để giữ tương thích đồng bộ 2 chiều `100%` với `v0.5.2`:**
   - **`+6` Lưu đồ OSCE tương tác mới (gắn lịch ôn `FSRS-5`):** (1) *Co thắt thanh quản chu phẫu*, (2) *Co thắt phế quản nặng trong mổ*, (3) *Phong bế tủy sống cao / toàn bộ*, (4) *Chảy máu lớn & Truyền máu khối lượng lớn chu phẫu*, (5) *Phòng ngừa đặt NKQ nhầm thực quản không nhận biết (`PUMA/DAS 2022`)*, (6) *Ngưng tim chu phẫu & ACLS người lớn (`AHA 2025`)*.
   - **`+6` Thang điểm nhị phân & Công thức tương tác mới trong Sổ tay (khớp trọn tập đơn vị 4 chiều của `calculate.rs`):** (1) *Thang điểm `STOP-BANG` (`0–8` điểm, 8 tiêu chí Có/Không)*, (2) *Chỉ số nguy cơ tim mạch chu phẫu `RCRI (Lee)` (`0–6` điểm, `AHA/ACC 2024`)*, (3) *Thang điểm tầm soát nhiễm khuẩn huyết `qSOFA` (`0–3` điểm, `SSC 2021`)*, (4) *Thang điểm sàng lọc suy yếu người cao tuổi `FRAIL` (`0–5` điểm)*, (5) *Cân nặng hiệu chỉnh béo phì `ABW = IBW + 0,4 × (TBW − IBW)` (`kg`)*, (6) *Thể tích nhũ tương `Lipid 20%` bolus cấp cứu `LAST` (`1,5 mL/kg`, đơn vị `mL`)*. *(Các công thức rẽ nhánh hoặc đa bậc như `4-2-1`, `ABL`, `Aldrete 0–10`, `Cockcroft-Gault`, `ASA-PS`, `Mallampati`, `RASS` được giữ/bổ sung ở `Tra nhanh` — nơi đã hỗ trợ sẵn `Expression::Cases` và mọi đơn vị hiển thị mà không gây lỗi `validate_batch` khi đồng bộ `ASH_STUDY_RESOURCES_V1` với thiết bị cũ).*
   - Cập nhật đồng bộ 4 điểm mã nguồn cho `R2`: (a) `verified_r1` (`quick.rs`) và `matchesR1` (`quick/catalog.ts`) chấp nhận `packVersion` thuộc `["R1", "R2"]` và cho phép `Content::Guideline` liên kết tới `osce | score | formula`; (b) `revisions::search_resources` (`revisions.rs`) trả đúng `packVersion` thực tế thay vì gán cứng `"r1"`; (c) `CommandPalette.tsx` chỉ ẩn bản sao `OSCE/Sổ tay` khi khớp `1-1` (`flowchart/formula/score`), không ẩn trạm `OSCE` khi liên kết từ một `Guideline` rộng, đồng thời bổ sung icon cho `kind: "guideline"` để tránh `TypeError` khi bấm `Ctrl+K`; (d) mọi mục `R2` `kind != "osce"` khai báo đầy đủ khối `"textbook"` và `sources.location` chuẩn cú pháp `parse_reference_source`.
4. **`[Quyết định kỹ thuật đề xuất #4]` Dựng `D:\Dev\ash-content-factory` bằng Python + CLI kiểm chứng Rust của `ash-core`:**
   - Gồm kho nguồn chuẩn `guidelines_md/` (`28` hồ sơ Markdown đầy đủ phục vụ biên soạn câu hỏi + sinh JSON `quick-guideline-*.json`), bộ chuyển đổi đề thi (`docx_ingestor`, `pdf_text_ingestor`, `apkg_ingestor`), bộ kiểm định NBME & chống trùng ngữ nghĩa với `6.744` câu `gmhs-master-v2.0.json.gz`, và trình đóng gói `GMHS_MASTER_QBANK_PACKAGE_V1` được kiểm tra trực tiếp bằng một test/binary Rust gọi `ash_core::qbank::gmhs_zip::read_and_verify_gmhs_zip` trước khi xuất xưởng.
5. **`[Quyết định kỹ thuật đề xuất #5]` Chạy Lô Pilot `~80` câu hỏi trước khi nhân rộng toàn kho & Quy tắc nhập `.zip` hai thiết bị:**
   - Trước khi xuất hàng nghìn câu, chạy thử **Lô Pilot `v1` (`~80` câu = `40` câu chuyển đổi chuẩn hóa từ đề CK1/DOCX + `40` câu vignette mới từ Guideline `2023–2026` & `Miller 10`/`Morgan 7`)** kèm phiếu duyệt HTML ngoại tuyến để bạn kiểm tra chất lượng trước khi mở rộng (`v2`, `v3`...).
   - Do `ash-sync` chỉ đồng bộ tiến độ làm bài và lịch `FSRS-5` (không truyền tệp ngân hàng câu hỏi `.zip` qua Google Drive), gói `gmhs-expansion-2026-vN.zip` sẽ được **nhập một lần trên cả Windows lẫn `Red Magic Astra`**; đồng bộ Drive tự động khớp toàn bộ lượt làm bài và lịch ôn giữa hai máy (kể cả các sự kiện `Deferred` nếu lỡ đồng bộ trước khi nhập ZIP).
6. **`[Quyết định kỹ thuật đề xuất #6]` Bảo toàn thứ tự & thống kê `13` học phần khi chạy đa nguồn `QBank`:**
   - Trong `gmhs-expansion-2026`, tệp `taxonomy.json` bắt buộc sao chép **nguyên văn `100%`** danh sách `13` `modules` và `98` `lessons` (`id`, `code`, `name`, `orderIndex`, `isSystemSeed`) từ catalog gốc `gmhs-master-v2.0` để cơ chế gộp theo `release_id` mới nhất trong `session.rs` / `dashboard.rs` không làm đổi tên hay xáo trộn thứ tự của `6.741` câu hỏi cũ. Đồng thời sửa nhẹ `query_qbank_stats` (`importer.rs`) sang đếm `DISTINCT external_id` để màn hình `Cài đặt` luôn hiển thị đúng `13` chuyên đề thay vì nhân đôi lên `26`.

---

## 6. Thiết kế Chi tiết Chặng 1 — Guideline `2023–2026` (`Tra nhanh`) & `OSCE/Sổ tay` (`R2`)

### 6.1 Hợp đồng Dữ liệu `Content::Guideline` trong `crates/ash-core/src/resources/quick/`
Mở rộng `model::Content` (giữ `#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]` tương thích ngược `100%` với `43` tệp `quick-*.json` hiện hữu):

```rust
Guideline {
    organization: String,          // VD: "ASA · 2023" hoặc "AHA/ACC · 2024"
    published_year: u16,           // VD: 2024, 2025, 2026
    supersedes: Option<String>,    // VD: "Thay thế AHA/ACC 2014; đối chiếu ESC 2022"
    key_updates: Vec<Cited>,       // 3–6 điểm thay đổi cốt lõi so với thực hành cũ
    recommendations: Vec<GuidelineRec>, // Các khuyến cáo phân nhóm rõ ràng
    thresholds: Vec<Lookup>,       // Bảng mốc thời gian dừng thuốc / ngưỡng xét nghiệm / liều
    pitfalls: Vec<Cited>,          // Bẫy lâm sàng & giới hạn áp dụng (non-CDS)
}

pub(super) struct GuidelineRec {
    pub section: String,                      // Nhóm tình huống (VD: "Thuốc ức chế P2Y12", "Hóa giải Sugammadex")
    pub statement: Cited,                     // Khuyến cáo tiếng Việt trỏ tới anchor_ids của chính source_id Guideline
    pub strength: Option<String>,             // Mức khuyến cáo / bằng chứng theo nguồn (VD: "Class I · LOE A", "Strong")
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub textbook_anchor_ids: Vec<String>,     // Neo đối chiếu trang PDF sách giáo trình (kiểm đa nguồn qua refs.check(..., None))
}
```

- **Quy tắc xác thực (`quick/validate.rs`) & Tìm kiếm (`searchQuick`):**
  - Mọi `Cited` giữ nguyên bất biến `anchor_ids` thuộc đúng `Cited.source_id` (tránh lỗi `wrong_book`); phần đối chiếu chéo sang `4` bộ sách đã ghim trong `editions.json` (`miller10`, `morgan7`, `mgh10`, `oxford5`) đi qua `textbook_anchor_ids` hoặc `Lookup`.
  - Mọi `Source` khai báo đầy đủ trường `rights` không rỗng và có ít nhất `1` `Anchor` được tham chiếu (không để `unused_anchor`); mỗi tệp JSON `<= 512 KiB` và ghim SHA-256 trong `APPROVED_ITEMS`.
  - Vì `searchQuick` tìm kiếm trên RAM qua `[title, ...aliases, group]`, mỗi tệp `quick-gl-*.json` bắt buộc liệt kê đầy đủ tên viết tắt, nhóm thuốc và hoạt chất chủ chốt (ví dụ `DOAC`, `rivaroxaban`, `apixaban`, `clopidogrel`, `GLP-1`, `semaglutide`, `TOF`, `sugammadex`...) trong `payload.aliases` để tìm thấy tức thì qua ô tìm `Tra nhanh` và `Ctrl+K`.
  - Nhánh UI của Chặng 1 sẽ tách từ `origin/main` **sau khi** chuỗi `3` PR `#375–#377` hoàn tất để `GuidelineView` tích hợp thẳng vào bố cục 2 cột `ReadingFrame.tsx` + `.quick-rail`.

### 6.2 Danh mục `28` Hồ sơ Guideline Chuẩn hóa & Cập nhật (`2020–2026`)
Gom gọn và cập nhật toàn bộ `42` tham chiếu của `SOURCE_MAP.md` theo `8` cụm chuyên khoa (tra cứu xác minh các bản cập nhật chính thức mới nhất đến `2026` khi biên soạn):

| Cụm chuyên đề | Các hồ sơ Guideline tích hợp (`quick-gl-*.json`) |
| :--- | :--- |
| **1. Đường thở & Hô hấp (`5`)** | `DAS 2025` Đặt NKQ khó ngoài dự kiến người lớn (so sánh `DAS 2015`); `ASA 2022` Đường thở khó (người lớn & nhi); `DAS 2020` Đặt NKQ tỉnh (`ATI`); `PUMA/DAS 2022` Phòng đặt NKQ nhầm thực quản; `DAS 2012` Rút NKQ an toàn & `DAS 2018` Đặt NKQ tại ICU. |
| **2. Giãn cơ, Nhịn ăn & GLP-1RA (`4`)** | `ASA 2023 & ESAIC 2023` Theo dõi định lượng `TOF` & Hóa giải giãn cơ; `ESAIC 2026` Giãn cơ nhi khoa; `ASA 2023 & ESAIC 2022` Nhịn ăn trước mổ người lớn & trẻ em; `Multi-Society 2024–2025` Quản lý thuốc đồng vận `GLP-1` chu phẫu. |
| **3. Tim mạch & Cấp cứu Hồi sức (`4`)** | `AHA/ACC 2024` & `ESC 2022` Đánh giá/quản lý tim mạch phẫu thuật ngoài tim; `AHA 2025` `ACLS` & Hồi sức ngưng tim người lớn; `AHA 2020/2025` `PALS` Hồi sức nhi; `SSC 2021` Sốc nhiễm khuẩn & vận mạch. |
| **4. Gây tê vùng & Chống đông (`4`)** | `ASRA 2025` (`5th Ed`) & `ESAIC/ESRA 2022` Gây tê vùng trên bệnh nhân dùng thuốc chống huyết khối (bảng mốc ngưng/dùng lại `DOACs`, `P2Y12`, `Heparin`); `ASRA 2020` Ngộ độc thuốc tê `LAST`; `Multisociety 2023` Đau đầu sau thủng màng cứng (`PDPH`); `ESAIC PERSEUS 2020` Siêu âm gây tê vùng. |
| **5. Huyết học & Truyền máu (`3`)** | `AABB 2023` Truyền hồng cầu lắng & `AABB 2025` Truyền tiểu cầu; `ESAIC 2023` Chảy máu nặng chu phẫu; `European 2023` (`6th Ed`) Chảy máu chấn thương nặng & đông máu. |
| **6. Sản khoa & Đau sau mổ / PONV (`3`)** | `International Consensus 2018` Dự phòng/xử trí tụt huyết áp sau tê tủy sống mổ lấy thai; `PROSPECT 2021+` Giảm đau đa mô thức mổ lấy thai; `SAMBA 2020` (`4th Consensus`) Dự phòng & điều trị `PONV`. |
| **7. Cấp cứu Đặc thù GMHS (`3`)** | `MHAUS / AAGBI 2021 / JSA 2025` Tăng thân nhiệt ác tính (`MH`); `WAO 2020 / RCUK 2024` Phản vệ chu phẫu; `AAGBI 2015` Hội chứng gắn xi măng xương (`BCIS`). |
| **8. Thần kinh & Dinh dưỡng Chu phẫu (`2`)** | `AHA/ASA 2023` Xuất huyết dưới nhện do vỡ phình mạch (`aSAH`) & `BTF 2017/2020` Chấn thương sọ não nặng (`TBI`); `ESPEN 2023` Dinh dưỡng ICU & `ESPEN 2025` Dinh dưỡng ngoại khoa. |

### 6.3 Giao diện Đọc Guideline trên Windows & Tablet `Red Magic Astra`
- Trong `QuickBrowser.tsx` / `catalog.ts`: thêm tab/bộ lọc danh mục **`Khuyến cáo`** (`categories = { drug: 'Thuốc', formula: 'Công thức', flowchart: 'Lưu đồ', guideline: 'Khuyến cáo' }`), cho lọc nhanh theo nhóm chuyên khoa và tìm kiếm không dấu theo cả tên viết tắt (`ASRA`, `DAS`, `GLP-1`, `TOF`, `DOAC`, `clopidogrel`, `rivaroxaban`, `sugammadex`...).
- Trong `QuickArticle.tsx`: dựng khung hiển thị **`GuidelineView`** tuân thủ token `UI v2.1` (`Ivory` / `Hybrid` / `Obsidian`, tương phản `>= 4,5:1`, vùng chạm `>= 48 dp` cho `Red Magic Astra` dọc `~752×1200 dp` và ngang `~1200×752 dp`):
  1. Dải nhận diện đầu trang: Tổ chức · Năm ban hành · Ghi chú bản thay thế (`supersedes`).
  2. Hộp nổi bật **`Điểm cập nhật cốt lõi`** (`key_updates`).
  3. Bảng **`Mốc thời gian / Ngưỡng & Liều học thuật`** (`thresholds` — đặc biệt hữu ích khi tra mốc ngưng chống đông, nhịn ăn, ngưỡng `TOF ratio >= 0,9`, ngưỡng `Hb`/tiểu cầu).
  4. Danh sách **`Khuyến cáo theo tình huống`** kèm huy hiệu mức bằng chứng (`strength`) và nút bấm mở nguồn PDF tại chỗ (`QuickSourcePane`) khi có neo sách.
  5. Khối **`Lưu ý & Bẫy lâm sàng`** + nút chuyển thẳng sang trạm luyện `OSCE` / công thức `Sổ tay` (`FSRS-5`) nếu có liên kết `r1`.

---

## 7. Thiết kế Chi tiết Chặng 2 — Pipeline Mở rộng `QBank` (`D:\Dev\ash-content-factory`)

### 7.1 Cấu trúc Workspace Học liệu Độc lập (Ngoài Git của App)
```text
D:\Dev\ash-content-factory\
  ├── pyproject.toml / scripts/
  ├── knowledge/
  │   ├── SOURCE_MAP.md                 # Bản sao chuẩn hóa 13 học phần · 98 bài giảng
  │   ├── guidelines_2026_md/           # 28 hồ sơ Guideline đầy đủ từ Chặng 1
  │   └── book_aliases.json             # Đồng bộ từ quick/v1/editions.json + 30 sách cốt lõi D:\HOC\01_SACH
  ├── dedup_index/
  │   └── baseline_6744_fingerprints.sqlite  # Chỉ mục FTS + SimHash/MinHash từ gmhs-master-v2.0.json.gz
  ├── staging/
  │   ├── track_converted/              # Câu hỏi chuyển đổi từ DOCX/PDF/APKG trong 03_ON_THI_TOT_NGHIEP
  │   ├── track_vignettes/              # Vignette mới từ Guideline 2023–2026 & 30 sách cốt lõi
  │   └── review_reports/               # Báo cáo HTML ngoại tuyến để PO duyệt từng lô
  └── releases/
      └── gmhs-expansion-2026-v1.zip    # Gói GMHS_MASTER_QBANK_PACKAGE_V1 đã qua Rust verifier
```

### 7.2 Quy trình 5 Bước Biên soạn & Kiểm định Chất lượng
1. **Bước 1 — Trích xuất & Chuẩn hóa Nguồn (`Ingest`):**
   - *Luồng chuyển đổi đề sẵn có (`03_ON_THI_TOT_NGHIEP`):* Parser đọc `CÂU HỎI ÔN THI GMHS 2609.docx`, các PDF đề thi có lớp chữ (`Đề thi đầu vào CK1 2025.pdf`, `Tổng hợp đề thi.pdf`, `done Tốt nghiệp ĐHk41.pdf`) và SQLite bên trong `.apkg` (`Stanford CA-1 Guide.apkg`). Chuẩn hóa nghiêm ngặt về đúng **`4` lựa chọn `A, B, C, D`** đơn đáp án đúng (khớp ràng buộc cứng `CHECK (ordinal BETWEEN 1 AND 4)` của `SQLite Schema v1` và `EXPECTED_OPTION_IDS` trong [gmhs_payload.rs](file:///d:/Dev/anesthesia-study-hub/crates/ash-core/src/qbank/gmhs_payload.rs); với câu đề cũ `5` lựa chọn `A–E`, gộp hoặc lược bỏ `1` phương án nhiễu yếu nhất để giữ đúng `4` phương án chuẩn), điền đủ `rationale` cho cả `4` lựa chọn, `keyInfoPhrases` (`1..=5`), `tags` (`2..=10`), `attendingTip`, `keyLearningPoint`, `referenceSource`, và gán `module_external_id` + `lesson_external_id` khớp `taxonomy.json` nguyên bản của `gmhs-master-v2.0`.
   - *Rà soát chống đáp án cũ:* Mọi câu chuyển đổi từ đề cũ được đối chiếu tự động theo từ khóa chủ đề với `28` hồ sơ Guideline `2023–2026`; nếu chạm chủ đề đã đổi khuyến cáo, bắt buộc cập nhật giải thích/đáp án theo chuẩn mới và ghi rõ *"Lưu ý cập nhật theo Guideline [Tên/Năm]"* trong `rationale`.
2. **Bước 2 — Biên soạn Ca lâm sàng Mới (`NBME/CK1 Vignettes`):**
   - Mỗi câu gồm: bệnh cảnh lâm sàng rõ ràng (tuổi, bối cảnh phẫu thuật, sinh hiệu `vitals` nếu phù hợp), câu dẫn hỏi quyết định xử trí/cơ chế bậc 2–3, `1` đáp án đúng và các phương án nhiễu hợp lý, giải thích chi tiết vì sao đúng / vì sao từng phương án nhiễu sai, `1–4` cụm `keyInfoPhrases` khớp chính xác chuỗi con trong `stem` để bật nút manh mối `H` ở chế độ `Tutor`, `attending_tip` ngắn gọn và `reference_source`.
3. **Bước 3 — Liên kết Trích dẫn Mở thẳng PDF (`Citation Alignment`):**
   - Định dạng `reference_source` tuân thủ chặt cú pháp của [citation_resolver.rs](file:///d:/Dev/anesthesia-study-hub/crates/ash-core/src/knowledge/citation_resolver.rs) (ví dụ: `"Miller's Anesthesia 10th Ed, Ch. 24, p. 814; ASA 2023 Neuromuscular Blockade Guideline"`), kiểm tra tự động tên sách khớp `aliases` của kho sách người dùng để bấm mở đúng trang PDF trên cả Desktop Split View lẫn Android Tablet.
4. **Bước 4 — Chống trùng & Kiểm định Kỹ thuật (`Validation Gate`):**
   - **Chống trùng 2 lớp:** Loại bỏ hoặc gộp mọi câu trùng khớp chuẩn hóa hoặc tương đồng ngữ nghĩa cao với `6.744` câu trong `gmhs-master-v2.0.json.gz` cũng như trùng nội bộ giữa các đề thi.
   - **Kiểm chuẩn cấu trúc NBME & `GMHS v1`:** Kiểm không lộ đáp án ở đề, độ dài phương án cân đối, `keyInfoPhrases` khớp đúng chữ trong `stem`, JSON chuẩn hóa nghiêm ngặt (`canonical_json.rs`), mã băm `content_sha256` / `taxonomy_sha256` / `case_sha256`, đóng gói `.zip` không chứa directory entry và tỷ lệ nén từng tệp `uncompressed / compressed <= 30` (tránh chốt `MAX_COMPRESSION_RATIO` trong [gmhs_zip.rs](file:///d:/Dev/anesthesia-study-hub/crates/ash-core/src/qbank/gmhs_zip.rs)), sau đó chạy trực tiếp trình kiểm Rust `read_and_verify_gmhs_zip` (`0` lỗi).
5. **Bước 5 — Cổng Duyệt Lô Pilot & Đóng gói Tăng dần:**
   - Xuất `gmhs-expansion-2026-v1.zip` (`provider_key = "gmhs"`, `catalog_external_id = "gmhs-expansion-2026"`, `catalog_version = 1`) cho **Lô Pilot `~80` câu** kèm bảng xem nhanh HTML ngoại tuyến. Sau khi bạn duyệt Lô Pilot, pipeline tiếp tục xuất `catalog_version = 2, 3...` theo từng cụm học phần; khi nhập bản mới vào app, `importer.rs` tự động giữ nguyên lịch `FSRS-5` của các câu không đổi và chỉ thêm câu mới!

---

## 8. Phần Trao quyền cho Kỹ sư Triển khai (`What's Left to the Builder`) & Cổng Nghiệm thu

### 8.1 Phần kỹ sư chủ động quyết định khi code
- Chi tiết chia component con bên trong `src/features/resources/quick/` cho `GuidelineView` (miễn tuân thủ token CSS `UI v2.1`, không thêm dependency ngoài, giữ `0` CDN và qua toàn bộ bài test `ds:check` + tương phản `>= 4,5:1`).
- Cách tách `1–3` Issue/PR nhỏ trên kho `nqquang1412/anesthesia-study-hub` cho Chặng 1 (ví dụ: PR 1 mở rộng model/validator Rust + UI `Content::Guideline` & nâng cầu `R1/R2`; PR 2 đóng gói `28` hồ sơ Guideline `quick-gl-*.json`; PR 3 bổ sung `12` mục tương tác `R2` vào `pack.rs`) ngay sau khi đồng bộ nhánh với `origin/main` và `3` PR `#375–#377`.
- Tổ chức module Python nội bộ và định dạng bảng HTML duyệt mẫu trong `D:\Dev\ash-content-factory`.

### 8.2 Cổng Kiểm chứng Bắt buộc (`Verification Gates`)
- **Với Chặng 1 (trong repo `anesthesia-study-hub`):**
  - Toàn bộ bộ lệnh chuẩn trên Windows PowerShell 5.1 xanh `100%`: `cargo test --workspace --locked`, `cargo clippy --workspace --locked --all-targets -- -D warnings`, `npx tsc --noEmit`, `npm test -- --run` (giữ nguyên biến `CI`), `npm run build`, `Assert-DistOfflineOnly`, `check-tracked-secrets.mjs`, `gitleaks`.
  - Test chuyên biệt xác nhận: mọi SHA-256 trong `APPROVED_ITEMS` và `APPROVED_FILES` khớp tuyệt đối; gọi IPC `quick_*` / `resource_*` khi đang mở `Exam` chính thức hoặc nháp đều trả `exam_active`; gõ tìm kiếm `Telex`/`VNI` (`isComposing` / `229`) không kích hoạt nhầm phím tắt; bố cục `Red Magic Astra` dọc (`752×1200 dp`) & ngang (`1200×752 dp`) ở `3` theme không tràn ngang.
- **Với Chặng 2 (trong `D:\Dev\ash-content-factory`):**
  - Bài kiểm Rust xác nhận gói `gmhs-expansion-2026-v1.zip` đi qua `read_and_verify_gmhs_zip` và `import_gmhs_zip` vào bản sao CSDL thử nghiệm có sẵn catalog gốc mà `unchanged_count` của catalog gốc không bị xáo trộn, `0` câu trùng với `6.744` câu cũ, `0` rò rỉ dữ liệu nhạy cảm (`gitleaks`).
