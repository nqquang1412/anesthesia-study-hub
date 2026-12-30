# Khôi phục & Cập nhật Guideline (`2020–2026`), Mở rộng `OSCE/Sổ tay R2` và Pipeline Mở rộng `QBank` — Implementation Plan

> **For agentic workers:** Triển khai tuần tự từng Task theo quy tắc `TDD` (viết test thất bại trước → code tối thiểu qua test → kiểm tĩnh & bảo mật), kết hợp điều phối chuyên viên (`ash-rust-engineer`, `ash-frontend-engineer`, `ash-qa-ci`, `ash-reviewer`) theo [OPERATIONS.md](file:///d:/Dev/anesthesia-study-hub/docs/team/OPERATIONS.md). Mọi lệnh shell viết cho **Windows PowerShell 5.1** (dùng `;` và kiểm `$LASTEXITCODE`, **cấm** dùng `&&` hoặc `||`).

**Goal:**
1. **Chặng 1 (`anesthesia-study-hub`):** Khôi phục và cập nhật `42` tham chiếu Guideline của workspace cũ thành **`28` hồ sơ Khuyến cáo lâm sàng chuẩn hóa (`2020–2026`)** đọc ngoại tuyến trong **Tra nhanh** (`Content::Guideline`, tab `Khuyến cáo` có đối chiếu trang PDF), đồng thời nâng cấp **OSCE & Sổ tay tương tác lên `R2`** (`+6` lưu đồ cấp cứu gắn lịch ôn `FSRS-5` + `+6` thang điểm nhị phân/công thức tương thích đồng bộ hai chiều `100%` với `v0.5.2`) và sửa thống kê đa nguồn `query_qbank_stats`.
2. **Chặng 2 (`D:\Dev\ash-content-factory` ngoài Git):** Xây dựng pipeline biên soạn & kiểm định học liệu từ `D:\HOC\03_ON_THI_TOT_NGHIEP`, `30` sách cốt lõi trong `D:\HOC\01_SACH` và bộ `28` Guideline mới; chống trùng với `6.744` câu gốc (`gmhs-master-v2.0.json.gz`), xác thực trực tiếp qua trình kiểm Rust `read_and_verify_gmhs_zip` và xuất xưởng **Lô Pilot `gmhs-expansion-2026-v1.zip` (`~80` câu)** kèm phiếu duyệt HTML ngoại tuyến trước khi mở rộng toàn kho.

**Architecture:**
- Tầng ứng dụng giữ nguyên `100%` `SQLite Schema v1` (`user_version = 1`), ngữ pháp `calculate.rs` và kênh đồng bộ `ASH_STUDY_RESOURCES_V1`. Phần đọc tóm tắt khuyến cáo đi qua `crates/ash-core/src/resources/quick/` (`quick_v1.zip` nhúng lúc build, ghim SHA-256 `APPROVED_ITEMS`, hỗ trợ neo đối chiếu đa nguồn `textbook_anchor_ids` tới `editions.json`), nối cầu `R1Reference` (`packVersion` `R1|R2`) sang các trạm `OSCE` và bài tập `Sổ tay` trong `pack.rs`.
- Tầng sản xuất học liệu `QBank` tách hoàn toàn sang `D:\Dev\ash-content-factory` (Python `3.11+` + crate/test kiểm định Rust liên kết `ash-core`), xuất gói `.zip` chuẩn `GMHS_MASTER_QBANK_PACKAGE_V1` dưới `provider_key = "gmhs"`, `catalog_external_id = "gmhs-expansion-2026"` với `taxonomy.json` sao chép nguyên văn `100%` `13` học phần · `98` bài giảng của gói gốc để nạp song song an toàn tuyệt đối với `6.741` câu đang học.

**Tech Stack:** Rust (`ash-core`, `src-tauri`, `rusqlite`, `serde_json`, `zip`, `sha2`), React 19, TypeScript, Tailwind CSS v4 / token `UI v2.1`, Vitest (`scripts/run-vitest.mjs` giữ nguyên `CI`), Python 3 (`python-docx`, `pypdf`/`pymupdf`, `sqlite3`, `pytest`), `gh` CLI, `gitleaks`.

**Approved Design Spec:** [2026-12-28-guideline-update-and-qbank-expansion-design.md](file:///C:/Users/JimmyNgo/.gemini/antigravity/brain/23070677-e1f8-4a01-8f1e-1ce65525ea78/2026-12-28-guideline-update-and-qbank-expansion-design.md) *(lưu vào `docs/specs/2026-12-28-guideline-update-and-qbank-expansion-design.md` ở Task 0)*

---

## Global Constraints & Review Focus

1. **Quản trị Git & Phối hợp 3 PR đang mở (`#375`, `#376`, `#377`):**
   - Chỉ thao tác với `nqquang1412/anesthesia-study-hub`; **cấm** commit/push trực tiếp vào `main`.
   - `d:\Dev\anesthesia-study-hub` hiện đứng ở `fbcc420` (sau `origin/main` `42` commits) và có `35` tệp `.tauri`/schema đang dirty. Dùng **`git worktree` mới tách sạch từ `origin/main`** (ví dụ `d:\Dev\ash-wt-guideline`) để không đụng chạm working tree đang dirty.
   - Ba PR đang mở `#375–#377` chỉ chạm `src/features/resources/quick/*` và `docs/design/TOKENS.md` (`0` tệp Rust). Vì vậy **Task 1 (Kho nguồn & Pipeline)** và **Task 2 (Rust `ash-core`)** chạy được ngay lập tức trên `origin/main`; **Task 3 (UI React `QuickBrowser`/`QuickArticle`/`ReadingFrame`)** tách nhánh ngay sau khi `#375–#377` được chốt/gộp vào `origin/main`.
2. **Zero-Secret, `Zero-PHI` & Ranh giới Học liệu:**
   - Tuyệt đối **không** đọc/in/commit `.env.local`, `keystore.properties`, `*.jks`, `data/**`, hay thư mục `D:\HOC\05_TAI_LIEU_KHAC\Ho_so_ca_lam_sang`.
   - Không commit sách PDF, tệp đề thi DOCX/APKG hay gói `.zip` QBank vào kho Git `nqquang1412/anesthesia-study-hub`.
3. **8 Chốt Hợp đồng Kỹ thuật đã Khóa từ `builder-check`:**
   - `taxonomy.json` của `gmhs-expansion-2026` phải khớp nguyên văn `13` modules · `98` lessons (`id`, `code`, `name`, `orderIndex`, `isSystemSeed`) của `gmhs-master-v2.0`.
   - `query_qbank_stats` đếm `DISTINCT` theo `external_id` để `Cài đặt` không nhân đôi `13` chuyên đề thành `26`.
   - Mọi câu hỏi QBank bắt buộc đúng **`4` lựa chọn `A, B, C, D`**, đủ `rationale`, `keyInfoPhrases` (`1..=5`), `tags` (`2..=10`), `.zip` `0` directory entry và tỷ lệ nén từng entry `uncompressed / compressed <= 30`.
   - Gói `R2` trong `pack.rs` giữ nguyên ngữ pháp `calculate.rs` (`score` nhị phân `0|1` và đơn vị 4 chiều v1) để không gãy `validate_batch` khi đồng bộ `ASH_STUDY_RESOURCES_V1` với bản `v0.5.2`.
   - `GuidelineRec` tách `statement: Cited` (trỏ `source_id` chính của Guideline) và `textbook_anchor_ids: Vec<String>` (kiểm đa nguồn `refs.check(..., None)`) để không vướng lỗi `wrong_book`, đồng thời điền đầy đủ từ khóa/hoạt chất vào `payload.aliases` và đăng ký icon `guideline` trong `CommandPalette.tsx`.

---

## File Structure

```text
# 1. Kho ứng dụng chính (trên nhánh/worktree sạch tách từ origin/main)
d:\Dev\anesthesia-study-hub\
├── docs/
│   ├── specs/2026-12-28-guideline-update-and-qbank-expansion-design.md
│   └── plans/2026-12-28-guideline-update-and-qbank-expansion-plan.md
├── crates/ash-core/
│   ├── src/
│   │   ├── qbank/importer.rs                         # Sửa query_qbank_stats dùng COUNT(DISTINCT ...)
│   │   └── resources/
│   │       ├── pack.rs                               # EMBEDDED + APPROVED_FILES mở rộng thêm 12 mục R2 (tổng 19)
│   │       ├── revisions.rs                          # search_resources đọc packVersion thật ("r1" | "r2")
│   │       ├── r2/                                   # +12 tệp JSON tương tác mới (6 OSCE + 6 Score/Formula)
│   │       │   ├── laryngospasm.json
│   │       │   ├── bronchospasm.json
│   │       │   ├── high-spinal.json
│   │       │   ├── major-hemorrhage.json
│   │       │   ├── puma-esophageal.json
│   │       │   ├── acls-periop-2025.json
│   │       │   ├── stop-bang.json
│   │       │   ├── rcri.json
│   │       │   ├── qsofa.json
│   │       │   ├── frail.json
│   │       │   ├── abw.json
│   │       │   └── lipid20-bolus.json
│   │       ├── quick.rs                              # APPROVED_ITEMS (+28 quick-gl-*) + verified_r1 (R1|R2 & Guideline)
│   │       └── quick/
│   │           ├── model.rs                          # + Content::Guideline & GuidelineRec
│   │           ├── validate.rs                       # + Nhánh xác thực Content::Guideline & textbook_anchor_ids
│   │           ├── tests.rs                          # + Unit tests hợp đồng Guideline & cầu R2
│   │           └── v1/items/
│   │               ├── quick-gl-01..28-*.json        # 28 hồ sơ Khuyến cáo chuẩn hóa (2020–2026)
│   │               └── quick-*.json                  # Cập nhật liên kết "r1" cho các mục nối sang R2
│   └── tests/
│       └── gmhs_importer_tests.rs                    # + Test đa nguồn QBank không nhân đôi module_count/lesson_count
└── src/
    ├── app/
    │   ├── CommandPalette.tsx                        # + Icon cho kind: 'guideline', giữ trạm OSCE khi link từ Guideline
    │   └── AppShellAndPalette.test.tsx               # + Regression test Ctrl+K với kết quả Guideline & R2
    └── features/resources/quick/
        ├── model.ts                                  # + Kiểu TypeScript cho GuidelineContent & GuidelineRec
        ├── catalog.ts                                # + categories.guideline = 'Khuyến cáo' & matchesR1 cho R1|R2
        ├── QuickBrowser.tsx                          # + Bộ lọc 'Khuyến cáo' & nhãn tìm kiếm mới
        ├── QuickArticle.tsx                          # + Render <GuidelineView /> & nhãn nút mở R1/R2 theo targetKind
        ├── GuidelineView.tsx                         # Khung đọc Tóm tắt Guideline tương thích ReadingFrame/.quick-rail
        ├── guideline.css                             # Token UI v2.1 cho 3 theme, vùng chạm >= 48 dp
        └── QuickBrowser.test.tsx                     # + Vitest cho tìm kiếm aliases, hiển thị Guideline & cầu R2

# 2. Workspace học liệu độc lập ngoài Git của App
D:\Dev\ash-content-factory\
├── pyproject.toml
├── Cargo.toml                                        # Binary/test nhỏ gọi trực tiếp ash-core để verify gói .zip
├── src_rust/verify_zip.rs                            # Kiểm read_and_verify_gmhs_zip & giả lập import song song 2 nguồn
├── factory/
│   ├── taxonomy_lock.py                              # Trích & khóa nguyên bản 13 modules / 98 lessons từ seed v2.0
│   ├── dedup_index.py                                # Chuẩn hóa tiếng Việt + FTS5/SimHash trên 6.744 câu gốc
│   ├── guideline_builder.py                          # Chuyển 28 hồ sơ Markdown -> quick-gl-*.json + tính SHA-256
│   ├── ingestors/
│   │   ├── docx_exam.py                              # Đọc CÂU HỎI ÔN THI GMHS 2609.docx -> chuẩn hóa 4 đáp án A-D
│   │   ├── pdf_exam.py                               # Đọc PDF đề thi có lớp chữ trong 03_ON_THI_TOT_NGHIEP
│   │   └── apkg_deck.py                              # Đọc SQLite trong .apkg (Stanford CA-1 / Sinh lý YDS)
│   ├── validators/
│   │   ├── nbme_rules.py                             # Kiểm 4 lựa chọn, rationale, keyInfoPhrases khớp stem, chống lộ đáp án
│   │   ├── citation_check.py                         # Đối chiếu định dạng citation_resolver & aliases kho sách
│   │   └── guideline_freshness.py                    # Cảnh báo câu đề cũ chạm ngưỡng đã đổi theo Guideline 2023–2026
│   ├── packager_gmhs_v1.py                           # Sinh 6 role JSON + MD + TXT, nén <= 30x ratio, 0 dir entry
│   └── html_review_sheet.py                          # Xuất phiếu duyệt mẫu HTML 100% offline cho Chủ dự án
├── knowledge/
│   ├── SOURCE_MAP.md
│   ├── canonical_taxonomy.json
│   └── guidelines_2026_md/                           # 28 hồ sơ Markdown khuyến cáo đầy đủ
├── tests/                                            # Bộ pytest kiểm parser, dedup, citation & ratio nén ZIP
└── releases/
    ├── pilot-v1-review.html
    └── gmhs-expansion-2026-v1.zip
```

---

### Task 0: Đồng bộ `origin/main`, Tạo Worktree Sạch & Khởi tạo Milestone / Issues Thực thi trên `anesthesia-study-hub`

**Files:**
- Create (trong worktree nhánh tài liệu tách từ `origin/main`):
  - `docs/specs/2026-12-28-guideline-update-and-qbank-expansion-design.md`
  - `docs/plans/2026-12-28-guideline-update-and-qbank-expansion-plan.md`

- [ ] **Step 1: Xác minh remote `anesthesia-study-hub`, trạng thái PR mở `#375–#377` và fetch `origin/main` mới nhất**

```powershell
git remote -v
git fetch origin main; if ($LASTEXITCODE -ne 0) { throw "git fetch failed" }
gh pr list --repo nqquang1412/anesthesia-study-hub --state open
```
Expected: Cả `fetch` và `push` đều trỏ đúng `https://github.com/nqquang1412/anesthesia-study-hub.git`.

- [ ] **Step 2: Mở Milestone và các Issue thực thi Chặng 1 trên GitHub (`nqquang1412/anesthesia-study-hub`)**

Kiểm tra chống trùng trên Issues mở/đóng trước khi tạo, sau đó tạo `3` Issue nhỏ gọn cho phần thay đổi mã nguồn ứng dụng:
1. **Issue 1A (Core & UI Khuyến cáo):** Mở rộng hợp đồng `Content::Guideline` trong `Tra nhanh`, cầu nối `R1/R2`, sửa `query_qbank_stats` đa nguồn và giao diện đọc `Khuyến cáo` + `CommandPalette` *(ghi chú phụ thuộc: phần UI nối sau `#375–#377`)*.
2. **Issue 1B (Gói `28` Hồ sơ Guideline `2020–2026`):** Tích hợp và ghim SHA-256 cho `28` tệp `quick-gl-*.json` đã đối chiếu nguồn chính thức & giáo trình `editions.json`.
3. **Issue 1C (Gói `OSCE & Sổ tay R2`):** Bổ sung `12` mục tương tác `R2` (`6` lưu đồ `FSRS-5` + `6` thang điểm/công thức) vào `pack.rs` và nối liên kết `r1` từ `Tra nhanh`.

- [ ] **Step 3: Tạo `git worktree` sạch từ `origin/main` và lưu Đặc tả + Kế hoạch đã duyệt**

```powershell
git worktree add ..\ash-wt-guideline -b feat/<id-1A>-guideline-contract origin/main; if ($LASTEXITCODE -ne 0) { throw "worktree add failed" }
```
Chép nội dung Đặc tả và Kế hoạch đã duyệt vào `..\ash-wt-guideline\docs\specs\2026-12-28-guideline-update-and-qbank-expansion-design.md` và `..\ash-wt-guideline\docs\plans\2026-12-28-guideline-update-and-qbank-expansion-plan.md` (`UTF-8 without BOM`, `LF`).

---

### Task 1: Khởi tạo `D:\Dev\ash-content-factory`, Khóa `canonical_taxonomy.json`, Chỉ mục Chống trùng `6.744` Câu & Biên soạn `28` Hồ sơ Guideline (`2020–2026`)

**Files:**
- Create: `D:\Dev\ash-content-factory\pyproject.toml`
- Create: `D:\Dev\ash-content-factory\factory\taxonomy_lock.py`
- Create: `D:\Dev\ash-content-factory\factory\dedup_index.py`
- Create: `D:\Dev\ash-content-factory\factory\guideline_builder.py`
- Create: `D:\Dev\ash-content-factory\tests\test_foundation.py`
- Create: `D:\Dev\ash-content-factory\knowledge\guidelines_2026_md\01..28_*.md`

- [ ] **Step 1: Viết bộ test nền tảng thất bại trước (`tests/test_foundation.py`)**

Kiểm tra 3 hợp đồng bất biến:
1. `taxonomy_lock` đọc gói gốc / cấu trúc `13` học phần · `98` bài giảng, giữ nguyên thứ tự `orderIndex`, `code`, `id` không sinh lại từ tiêu đề tự do.
2. `dedup_index` nạp đủ `6.744` câu từ `D:\BACKUPS\GMHS-QBANK\git-cleanup-20261129-003617\governance-and-academic\public\seed\gmhs-master-v2.0.json.gz`, phát hiện chính xác cả bản sao nguyên văn lẫn biến thể đổi dấu câu/từ đồng nghĩa gần (`similarity >= 0.82`).
3. `guideline_builder` xuất JSON khớp schema `quick/v1` (`packVersion: 1`, `sha256` chuẩn hóa, không có `anchor_id` mồ côi, tách `statement.anchorIds` thuộc `sourceId` chính và `textbookAnchorIds` thuộc `editions.json`).

- [ ] **Step 2: Cài đặt `taxonomy_lock.py`, `dedup_index.py`, `guideline_builder.py` và chạy `pytest`**

```powershell
python -m pytest D:\Dev\ash-content-factory\tests\test_foundation.py -q; if ($LASTEXITCODE -ne 0) { throw "pytest foundation failed" }
```
Expected: Toàn bộ tests đạt `PASS`; tệp `dedup_index/baseline_6744_fingerprints.sqlite` ghi nhận đúng `6744` bản ghi.

- [ ] **Step 3: Biên soạn & xác minh `28` hồ sơ Guideline chuẩn hóa (`2020–2026`) trong `knowledge/guidelines_2026_md/`**

Với từng cụm trong `8` cụm chuyên đề của Đặc tả Mục 6.2:
- Tra cứu xác nhận phiên bản chính thức mới nhất tính đến `2026` (DOI/PMID/URL tổ chức `ASA`, `DAS`, `AHA/ACC`, `ESC`, `ESAIC`, `ASRA`, `AABB`, `SSC`, `SAMBA`, `PROSPECT`, `MHAUS`, `ESPEN`, `BTF`) kết hợp đối chiếu trang PDF thực tế trên `4` bộ sách đã ghim trong `editions.json` (`Miller 10`, `Morgan & Mikhail 7`, `MGH 10`, `Oxford 5`) và sách trong `D:\HOC\01_SACH`.
- Mỗi hồ sơ bắt buộc ghi rõ: `organization`, `publishedYear`, `supersedes`, `3–6` `keyUpdates`, bảng `thresholds` (mốc dừng thuốc/ngưỡng/liều có đơn vị tường minh), danh sách `recommendations` kèm mức khuyến cáo/bằng chứng nguyên bản từ nguồn, `pitfalls` (`non-CDS`), và danh sách `aliases` phong phú (tên viết tắt, hoạt chất tiếng Anh/Việt).

---

### Task 2: `crates/ash-core` — Mở rộng `Content::Guideline`, Cầu `R1/R2` & Sửa `query_qbank_stats` Đa nguồn (TDD)

**Files (trong worktree `ash-wt-guideline`):**
- Modify: `crates/ash-core/src/resources/quick/model.rs`
- Modify: `crates/ash-core/src/resources/quick/validate.rs`
- Modify: `crates/ash-core/src/resources/quick.rs`
- Modify: `crates/ash-core/src/resources/revisions.rs`
- Modify: `crates/ash-core/src/resources/quick/tests.rs`
- Modify: `crates/ash-core/src/qbank/importer.rs`
- Modify: `crates/ash-core/tests/gmhs_importer_tests.rs`

- [ ] **Step 1: Viết unit tests & integration tests thất bại trước trong `quick/tests.rs` và `gmhs_importer_tests.rs`**

1. Trong `quick/tests.rs`:
   - Test `Content::Guideline` hợp lệ (có cả `Anchor` thư mục `pages: []` của bài báo Guideline và `textbook_anchor_ids` trỏ sang `miller10`) đi qua `validate::payload` thành công.
   - Test từ chối `Guideline` thiếu `key_updates`, thiếu `recommendations`, có `textbook_anchor_ids` không tồn tại (`missing_anchor`), hoặc thừa `Anchor` không dùng (`unused_anchor`).
   - Test `Item::verified_r1` chấp nhận mục đích có `packVersion == "R2"` và cho phép `Content::Guideline` nối tới cả `osce`, `score` và `formula` (trả kèm `targetKind` đã xác minh).
   - Test `revisions::search_resources` trả `origin = "r2"` cho mục `packVersion: "R2"` và giữ `origin = "r1"` cho `7` mục `R1` cũ.
2. Trong `gmhs_importer_tests.rs`:
   - Test nhập `2` gói `.zip` khác `catalog_external_id` nhưng dùng chung `13` `module_external_id` và bài giảng: `query_qbank_stats` phải trả `source_count == 2`, `module_count == 13` (không bị nhân đôi thành `26`) và tổng `question_count` bằng tổng hai nguồn.

- [ ] **Step 2: Chạy `cargo test` xác nhận các test mới thất bại đúng kỳ vọng**

```powershell
Set-Location ..\ash-wt-guideline
cargo test -p ash-core --locked; if ($LASTEXITCODE -eq 0) { throw "expected red tests before implementation" }
```

- [ ] **Step 3: Triển khai thay đổi trong `quick/model.rs`, `quick/validate.rs`, `quick.rs`, `revisions.rs` và `qbank/importer.rs`**

- Bổ sung biến thể `Content::Guideline` và `GuidelineRec` (`#[serde(rename_all = "camelCase", deny_unknown_fields)]`, `#[serde(default, skip_serializing_if = "Vec::is_empty")] pub textbook_anchor_ids: Vec<String>`).
- Mở rộng `validate::payload` kiểm tra `organization`, `published_year`, `supersedes`, `key_updates`, `recommendations` (`refs.text(&rec.statement)` + `refs.check(&rec.textbook_anchor_ids, None)`), `thresholds` (`refs.table`), `pitfalls`.
- Cập nhật `Item::verified_r1` nhận `meta["packVersion"]` thuộc `["R1", "R2"]`, xác minh `body["kind"]` khớp (`Guideline` cho phép `["osce", "score", "formula"]`) và xuất thêm `targetKind` trên đối tượng `r1` trả về JSON `quick_get`.
- Sửa `revisions::search_resources` lấy `packVersion` viết thường (`"r1"` / `"r2"`) từ `pack::metadata`.
- Sửa `query_qbank_stats` trong `importer.rs` dùng `COUNT(DISTINCT m.external_id)` và `COUNT(DISTINCT m.external_id || ':' || l.external_id)`.

- [ ] **Step 4: Chạy `cargo test` & `cargo clippy` toàn workspace**

```powershell
Set-Location ..\ash-wt-guideline
cargo test --workspace --locked; if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
cargo clippy --workspace --locked --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { throw "clippy failed" }
```
Expected: `100%` Rust tests xanh, `0` cảnh báo Clippy.

---

### Task 3: `src/` Frontend — Tab `Khuyến cáo` (`GuidelineView`), `ReadingFrame` & `CommandPalette` (`Ctrl+K`)

> **Điều kiện bắt đầu Task 3:** Chỉ rebase/tách nhánh UI sau khi chuỗi PR `#375–#377` trên `origin/main` đã được xử lý xong để kế thừa nguyên vẹn `ReadingFrame.tsx` và `.quick-rail`.

**Files:**
- Modify: `src/features/resources/quick/model.ts`
- Modify: `src/features/resources/quick/catalog.ts`
- Modify: `src/features/resources/quick/QuickBrowser.tsx`
- Modify: `src/features/resources/quick/QuickArticle.tsx`
- Create: `src/features/resources/quick/GuidelineView.tsx`
- Create: `src/features/resources/quick/guideline.css`
- Modify: `src/app/CommandPalette.tsx`
- Test: `src/features/resources/quick/QuickBrowser.test.tsx`, `src/app/AppShellAndPalette.test.tsx`

- [ ] **Step 1: Viết Vitest regression tests thất bại trước**

1. `QuickBrowser.test.tsx`:
   - Tab lọc `Khuyến cáo` lọc đúng các mục `kind === 'guideline'`.
   - Tìm kiếm không dấu hoặc theo hoạt chất trong `aliases` (ví dụ `"rivaroxaban"`, `"glp-1"`, `"khuyen cao duong tho"`) trả đúng hồ sơ Guideline.
   - `GuidelineView` hiển thị đủ `Điểm cập nhật cốt lõi`, bảng `Mốc thời gian / Ngưỡng`, danh sách `Khuyến cáo` kèm huy hiệu mức bằng chứng, banner `non-CDS`, bấm mở nguồn PDF trên `QuickSourcePane` và nút chuyển sang trạm `OSCE` / `Sổ tay` (`R1` hoặc `R2`).
   - Kiểm tra gõ phím với `isComposing: true` / `keyCode: 229` (`Telex`/`VNI`) trong ô tìm kiếm không kích hoạt phím tắt điều hướng.
2. `AppShellAndPalette.test.tsx`:
   - Mở `Ctrl+K` tìm mục `kind: 'guideline'` hiển thị đúng icon & huy hiệu mà **không** văng `TypeError`, và không ẩn mất trạm `OSCE` độc lập được liên kết từ `Guideline`.

- [ ] **Step 2: Cài đặt `GuidelineView.tsx`, `guideline.css` và cập nhật `catalog.ts`, `QuickBrowser.tsx`, `QuickArticle.tsx`, `CommandPalette.tsx`**

- Dùng đúng biến màu/chữ/khoảng cách trong hệ thống token `UI v2.1` (`0` màu hex cứng ngoài bảng token, vùng chạm `>= 48px`, hỗ trợ xoay dọc `752×1200 dp` ↔ ngang `1200×752 dp` trên `Red Magic Astra` không mất vị trí đọc hoặc khung PDF đối chiếu).
- Trong `CommandPalette.tsx`: bổ sung `guideline` vào bảng meta/icon, hiển thị đúng nhãn `R1`/`R2`, và chỉ gộp ẩn mục `OSCE/Sổ tay` khi mục `Tra nhanh` có kiểu `1-1` (`flowchart`, `formula`, `score`).

- [ ] **Step 3: Chạy kiểm thử TypeScript, Vitest, Design System Check & Offline Bundle Check**

```powershell
Set-Location ..\ash-wt-guideline
npx tsc --noEmit; if ($LASTEXITCODE -ne 0) { throw "tsc failed" }
npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
npm run ds:check; if ($LASTEXITCODE -ne 0) { throw "ds:check failed" }
npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
. .\scripts\assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir .\dist
```
Expected: Toàn bộ Vitest, `tsc`, `ds:check` và `Assert-DistOfflineOnly` (`0` CDN) đạt `PASS`. Mở PR cho Issue 1A, chờ CI xanh và chạy review độc lập qua `ash-reviewer`.

---

### Task 4: Đóng gói `28` Hồ sơ Guideline `2020–2026` vào `Tra nhanh` (`quick/v1/items/quick-gl-*.json`)

**Files:**
- Create: `crates/ash-core/src/resources/quick/v1/items/quick-gl-*.json` (`28` tệp từ `guideline_builder.py`)
- Modify: `crates/ash-core/src/resources/quick.rs` (`APPROVED_ITEMS` thêm `28` cặp `(id, sha256)`)
- Test: `crates/ash-core/src/resources/quick/tests.rs`

- [ ] **Step 1: Xuất `28` tệp `quick-gl-*.json` từ `D:\Dev\ash-content-factory` và cập nhật `APPROVED_ITEMS`**

Chạy `guideline_builder.py` để xuất JSON chuẩn hóa (`UTF-8 without BOM`, `LF`, mỗi tệp `< 64 KiB`) và bảng mã băm SHA-256 cho `APPROVED_ITEMS` trong `crates/ash-core/src/resources/quick.rs`.

- [ ] **Step 2: Kiểm chứng toàn vẹn `quick_v1.zip`, dung lượng nén và tìm kiếm trên cả `71` mục (`43` cũ + `28` mới)**

```powershell
Set-Location ..\ash-wt-guideline
cargo test -p ash-core --locked; if ($LASTEXITCODE -ne 0) { throw "ash-core quick pack test failed" }
npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
node scripts/check-tracked-secrets.mjs; if ($LASTEXITCODE -ne 0) { throw "secrets check failed" }
gitleaks git --redact --no-banner; if ($LASTEXITCODE -ne 0) { throw "gitleaks failed" }
```
Expected: `Pack.skipped == 0`, đủ `71` mục `Tra nhanh`, tổng kích thước `quick_v1.zip` tăng `< 300 KiB`. Mở PR cho Issue 1B, chờ CI xanh và chạy `ash-reviewer`.

---

### Task 5: Nâng cấp `OSCE & Sổ tay` lên `R2` (`+6` Lưu đồ `FSRS-5` + `+6` Thang điểm/Công thức Tương tác)

**Files:**
- Create: `12` tệp JSON trong `crates/ash-core/src/resources/r2/*.json` (`packVersion: "R2"`, `language: "vi"`)
- Modify: `crates/ash-core/src/resources/pack.rs` (`EMBEDDED` + `APPROVED_FILES` mở rộng từ `7` lên `19`)
- Modify: các tệp `quick-*.json` và `quick-gl-*.json` tương ứng để gắn liên kết `"r1"` trỏ sang `12` mục `R2` mới + cập nhật SHA-256 trong `quick.rs`

- [ ] **Step 1: Viết tests kiểm chứng `19` mục tích hợp (`7` `R1` + `12` `R2`), lịch ôn `FSRS-5`, trình tính `calculate.rs` và tương thích ngược `v0.5.2`**

Kiểm tra:
1. `verify_embedded_pack` xác nhận `EMBEDDED.len() == 19`, `resource_pack_errors == 0`.
2. Toàn bộ `6` lưu đồ mới không có vòng lặp hay nút mồ côi, đăng ký được thẻ `FSRS-5` tất định `osce/<itemId>`, và `resource_sources` phân giải đúng sách qua `parse_reference_source` không cần thêm ngoại lệ vào `BUILTIN_SOURCE_LOCATION_OVERRIDES`.
3. Toàn bộ `4` thang điểm nhị phân (`STOP-BANG`, `RCRI`, `qSOFA`, `FRAIL`) và `2` công thức (`ABW` theo `kg`, `Lipid 20% bolus` theo `mL`) có `>= 2` ví dụ chuẩn đã kiểm chứng độc lập, dùng đúng tập đơn vị v1 để không phá `revisions::validate_batch` khi đồng bộ với thiết bị `v0.5.2`.
4. Kiểm tra cách ly khi thi: đang mở `Exam` chính thức hoặc nháp thì mọi lệnh đọc/tính/luyện trên mục `R2` và `Guideline` đều trả `exam_active`.

- [ ] **Step 2: Chạy trọn bộ Cổng Kiểm chứng Chặng 1 trên Windows PowerShell 5.1**

```powershell
Set-Location ..\ash-wt-guideline
cargo test --workspace --locked; if ($LASTEXITCODE -ne 0) { throw "cargo test failed" }
cargo clippy --workspace --locked --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { throw "clippy failed" }
npx tsc --noEmit; if ($LASTEXITCODE -ne 0) { throw "tsc failed" }
npm test -- --run; if ($LASTEXITCODE -ne 0) { throw "vitest failed" }
npm run build; if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
. .\scripts\assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir .\dist
node scripts/check-tracked-secrets.mjs; if ($LASTEXITCODE -ne 0) { throw "tracked secrets guard failed" }
gitleaks git --redact --no-banner; if ($LASTEXITCODE -ne 0) { throw "gitleaks failed" }
```
Expected: Tất cả `8` chốt xanh `100%`. Mở PR cho Issue 1C, chờ CI xanh và chạy `ash-reviewer`.

---

### Task 6: `D:\Dev\ash-content-factory` — Bộ Chuyển đổi Đề thi Sẵn có (`DOCX` / `PDF` / `.apkg`) & Cổng Đối chiếu Guideline `2023–2026`

**Files:**
- Create: `D:\Dev\ash-content-factory\factory\ingestors\docx_exam.py`
- Create: `D:\Dev\ash-content-factory\factory\ingestors\pdf_exam.py`
- Create: `D:\Dev\ash-content-factory\factory\ingestors\apkg_deck.py`
- Create: `D:\Dev\ash-content-factory\factory\validators\guideline_freshness.py`
- Create: `D:\Dev\ash-content-factory\tests\test_ingestors.py`

- [ ] **Step 1: Viết bộ test `test_ingestors.py` cho parser `DOCX`/`PDF`/`APKG` và bộ lọc `guideline_freshness`**

Kiểm tra:
- Tách chính xác câu dẫn, các phương án chọn và đáp án gốc từ mẫu `DOCX`/`PDF`/SQLite `.apkg`.
- Với câu gốc có `5` phương án (`A–E`), cờ bắt buộc chuyển về đúng `4` phương án `A–D` có đầy đủ `rationale` trước khi được phép sang trạng thái `published`.
- `guideline_freshness` tự động gắn cờ `needs_guideline_recheck` cho các câu chứa ngưỡng nhạy cảm (nhịn ăn, `TOF`/sugammadex, `GLP-1`, ngưng `clopidogrel`/`DOAC`, truyền máu/tiểu cầu, `ACLS`, `LAST` adrenaline `<= 1 µg/kg`).

- [ ] **Step 2: Triển khai các ingestors & chạy quét phân loại kho `D:\HOC\03_ON_THI_TOT_NGHIEP`**

```powershell
python -m pytest D:\Dev\ash-content-factory\tests\test_ingestors.py -q; if ($LASTEXITCODE -ne 0) { throw "pytest ingestors failed" }
```
Expected: Tests đạt `PASS`; xuất bảng thống kê số câu thô trích xuất được từ từng tệp trong `03_ON_THI_TOT_NGHIEP`, số câu trùng với `6.744` câu gốc và số câu cần cập nhật theo Guideline `2023–2026`.

---

### Task 7: `D:\Dev\ash-content-factory` — Bộ Kiểm định NBME/Trích dẫn, Trình Đóng gói `GMHS v1` & Cổng Xác thực Rust `ash-core`

**Files:**
- Create: `D:\Dev\ash-content-factory\factory\validators\nbme_rules.py`
- Create: `D:\Dev\ash-content-factory\factory\validators\citation_check.py`
- Create: `D:\Dev\ash-content-factory\factory\packager_gmhs_v1.py`
- Create: `D:\Dev\ash-content-factory\factory\html_review_sheet.py`
- Create: `D:\Dev\ash-content-factory\Cargo.toml` & `src_rust\verify_zip.rs`
- Create: `D:\Dev\ash-content-factory\tests\test_packager.py`

- [ ] **Step 1: Viết `test_packager.py` & binary Rust `verify_zip.rs` kiểm tra mức byte với `ash-core`**

`verify_zip.rs` liên kết trực tiếp `ash-core` (`path = "../anesthesia-study-hub/crates/ash-core"`) và `ash-storage` để thực hiện 3 bài kiểm thật trên tệp `.zip` xuất ra:
1. Gọi `ash_core::qbank::gmhs_zip::read_and_verify_gmhs_zip` (`0` lỗi cấu trúc, tỷ lệ nén `<= 30`, SHA-256 chuẩn hóa khớp `100%`).
2. Mở SQLite in-memory `Schema v1`, nạp một gói giả lập catalog gốc rồi nạp tiếp gói `gmhs-expansion-2026-v1.zip` qua `import_gmhs_zip`: xác nhận `source_count == 2`, `module_count == 13`, `lesson_count == 98`, tên & `order_index` của `13` học phần không đổi một ký tự nào, và mọi câu mới được lập chỉ mục vào `search_fts`.
3. Gọi `ash_core::knowledge::parse_reference_source` trên toàn bộ `reference_source` của câu mới để đảm bảo những câu trích dẫn giáo trình đều phân tách sạch tên sách, chương và trang.

- [ ] **Step 2: Triển khai `nbme_rules.py`, `citation_check.py`, `packager_gmhs_v1.py`, `html_review_sheet.py` và chạy kiểm thử kép Python + Rust**

```powershell
python -m pytest D:\Dev\ash-content-factory\tests -q; if ($LASTEXITCODE -ne 0) { throw "factory pytest failed" }
cargo test --manifest-path D:\Dev\ash-content-factory\Cargo.toml; if ($LASTEXITCODE -ne 0) { throw "rust zip verifier failed" }
```
Expected: Cả `pytest` lẫn trình kiểm Rust `ash-core` đều `PASS`.

---

### Task 8: Xuất Xưởng Lô Pilot `gmhs-expansion-2026-v1.zip` (`~80` Câu), Quét An toàn & Cổng Nghiệm thu của Chủ dự án

**Files:**
- Create: `D:\Dev\ash-content-factory\staging\pilot_v1\*.json` (`~80` câu: `40` câu chuyển đổi chuẩn hóa từ đề thi/Review + `40` câu vignette mới bám sát Guideline `2023–2026` & `Miller 10` / `Morgan 7` / `MGH 10` / `Oxford 5`)
- Create: `D:\Dev\ash-content-factory\releases\gmhs-expansion-2026-v1.zip`
- Create: `D:\Dev\ash-content-factory\releases\pilot-v1-review.html`

- [ ] **Step 1: Biên soạn, kiểm định `0` trùng lặp với `6.744` câu gốc và đóng gói `gmhs-expansion-2026-v1.zip`**

Chạy trọn pipeline cho Lô Pilot `~80` câu trải đều các điểm cập nhật nóng nhất (`DAS 2025`, `ASA/ESAIC 2023–2026 NMB`, `ASA 2023 Fasting`, `GLP-1RA 2024`, `AHA/ACC 2024 CV`, `ASRA 2025 Antithrombotic`, `AABB 2023–2025`, `AHA 2025 ACLS`, `ASRA LAST`...) và các đề ôn thi CK1/tốt nghiệp trong `03_ON_THI_TOT_NGHIEP`.

- [ ] **Step 2: Chạy cổng xác thực Rust `verify_zip`, quét `gitleaks` và kiểm tra `Zero-PHI`**

```powershell
cargo run --manifest-path D:\Dev\ash-content-factory\Cargo.toml -- D:\Dev\ash-content-factory\releases\gmhs-expansion-2026-v1.zip; if ($LASTEXITCODE -ne 0) { throw "GMHS v1 Rust verification failed" }
gitleaks dir --no-banner --redact D:\Dev\ash-content-factory; if ($LASTEXITCODE -ne 0) { throw "gitleaks factory scan failed" }
```
Expected: `VERIFY_GMHS_ZIP_PASS=True` (`new_count = 80`, `0` lỗi trích dẫn, `0` câu trùng với `6.744` câu gốc, `0` phát hiện từ `gitleaks`).

- [ ] **Step 3: Bàn giao Phiếu Duyệt Lô Pilot & Checklist Nghiệm thu `4` Bước trên Windows + `Red Magic Astra`**

Trình Chủ dự án:
1. Mở `D:\Dev\ash-content-factory\releases\pilot-v1-review.html` xem nhanh mẫu câu hỏi chuyển đổi & câu vignette mới.
2. Trên Windows Portable và trên tablet `Red Magic Astra`: mở **OSCE & Sổ tay → Tra nhanh → Khuyến cáo** kiểm tra tra cứu không dấu + mở trang PDF đối chiếu, và bấm thử 1 trạm `OSCE R2` mới đưa vào lịch `FSRS-5`.
3. Vào **Cài đặt → Học liệu → Nhập gói QBank ZIP**, chọn `gmhs-expansion-2026-v1.zip` trên cả Windows và `Red Magic Astra`: xác nhận `6.741` câu cũ + lịch ôn cũ giữ nguyên vẹn, tổng số câu tăng thêm `+80`, số chuyên đề giữ đúng `13`.
4. Sau khi Chủ dự án gật đầu với chất lượng Lô Pilot `v1`, mở khóa chạy tiếp các lô mở rộng quy mô lớn `catalog_version = 2, 3...` cho toàn bộ kho đề thi & `30` sách cốt lõi!
