# Bản thiết kế toàn repo và nơi đặt từng loại tệp

> Hồ sơ thiết kế ngày 29/12/2026. Các SHA, đường dẫn và trạng thái PR dưới đây thuộc thời điểm khảo sát. Xem [bản đồ hiện hành](../../ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) và [bằng chứng nghiệm thu](https://github.com/nqquang1412/anesthesia-study-hub/issues/444).

**Quyết định đã chốt.** Thiết kế toàn bộ kho trước khi chuyển tệp. Frontend được chia theo nghiệp vụ, có bản đồ tra cứu từ màn hình. Tám nhóm hiện tại là điểm xuất phát. Các đường dẫn mới bên dưới là đề xuất. Giữ nguyên hành vi sản phẩm.

## 1. Tổ chức theo cách người dùng tìm việc

Tìm theo tên màn hình, sau đó tìm nhóm sở hữu thao tác, nơi giữ trạng thái, lệnh gọi và kiểm thử. Ví dụ một thao tác trong Bàn học có thể dùng giao diện tra thuật ngữ của `knowledge/` và lệnh Rust thuộc `library`. Đề xuất đặt bảng tra trong `docs/ARCHITECTURE.md`, có liên kết từ README.

Bản trên máy `308c320` có 6 mục điều hướng và 8 thư mục tính năng. [PR #388](https://github.com/nqquang1412/anesthesia-study-hub/pull/388) ở `81501c9` có 7 mục. [AppShell.tsx](https://github.com/nqquang1412/anesthesia-study-hub/blob/81501c92632ac660aaa58f551ce426da7bb1e345/src/app/AppShell.tsx#L60-L95) tách OSCE và Sổ tay. [App.tsx](https://github.com/nqquang1412/anesthesia-study-hub/blob/81501c92632ac660aaa58f551ce426da7bb1e345/src/App.tsx#L1547-L1556) vẫn mở cùng `Resources` với hai chế độ. Nhánh này chưa gộp khi khảo sát.

## Bản đồ tra cứu theo màn hình ở 308c320

Đọc từ [menu Windows và Android](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/app/AppShell.tsx#L58-L95) tới nhóm sở hữu thao tác. Cột IPC ghi tên lệnh ví dụ và tên module dưới `src-tauri/src/commands/`. Đối chiếu [nơi đăng ký lệnh](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src-tauri/src/lib.rs#L447-L568) và nơi gọi thực tế. Các tệp test là điểm bắt đầu rà soát, chưa có kết quả chạy hồi quy trong đợt phân tích này.

| Tên trên giao diện hoặc điểm mở | Nơi bắt đầu dưới `src/features/` | Ví dụ IPC và nhóm lệnh Rust | Test UI gần nhất |
| - | - | - | - |
| Hôm nay | `dashboard/DashboardView.tsx` | `dashboard_get_snapshot` → `analytics` | `DashboardView.test.tsx` |
| Bàn học · Học trên di động | `workbench/WorkbenchView.tsx` → `useWorkbenchSession.ts` | `study_create_session` → `study` | `WorkbenchView.test.tsx` |
| Thư viện | `library/LibraryView.tsx` | `library_list_books` → `library` | `LibraryView.test.tsx` |
| Thẻ ghi nhớ · Thẻ trên di động | `flashcards/FlashcardsView.tsx` | `flashcard_get_due_queue` → `flashcards` | `FlashcardsAndSwipeStack.test.tsx` |
| OSCE & Sổ tay · OSCE trên menu | `resources/Resources.tsx` cho danh mục, `Practice.tsx` và `Editor.tsx` cho tác vụ con | `resource_list` → `resources` | `ResourcesCatalog.test.tsx` |
| Cài đặt · nhập bộ đề tích hợp | `settings/SettingsView.tsx` | `gmhs_import_builtin_qbank` → `slice1` | `BuiltinQBankRow.test.tsx` |
| Studio mở từ Hôm nay | `dashboard/DashboardView.tsx` → `studio/Studio.tsx` | `qbank_get_preview_question` → `library` | `Studio.test.tsx` |
| Tra thuật ngữ trong Bàn học | `workbench/useWorkbenchEvidence.ts` → `knowledge/TermInspectorCard.tsx` | `knowledge_lookup_term` → `library` | `WorkbenchView.test.tsx` |

## Ba đường đi cần kiểm chứng khi chuyển tệp

**Tạo phiên học.** [useWorkbenchSession](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/workbench/useWorkbenchSession.ts#L545-L550) giữ trạng thái tạo phiên. `study_create_session` đi qua [study.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src-tauri/src/commands/study.rs#L277) tới [qbank/session.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/crates/ash-core/src/qbank/session.rs#L1165). Luyện nháp dùng `practice_create_session` và mở lại dùng `study_get_session_state`. Đối chiếu [test phân biệt tạo mới và mở lại](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/workbench/WorkbenchView.test.tsx#L624-L688).

**Lấy thẻ đến hạn.** [FlashcardsView](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/flashcards/FlashcardsView.tsx#L611) giữ hàng đợi. `flashcard_get_due_queue` đi qua [flashcards.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src-tauri/src/commands/flashcards.rs#L469) tới [flashcards/store.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/crates/ash-core/src/flashcards/store.rs#L1287). Đối chiếu [test tải lô tiếp theo](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/flashcards/FlashcardsAndSwipeStack.test.tsx#L3401-L3408) và [test Rust](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/crates/ash-core/tests/flashcards_store_tests.rs#L669). Giữ tham số 100 từ UI và trạng thái chờ khi tải lô sau.

**Tra thuật ngữ.** [useWorkbenchEvidence](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/workbench/useWorkbenchEvidence.ts#L357-L375) giữ từ được chọn và bỏ phản hồi cũ. `knowledge_lookup_term` đi qua [library.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src-tauri/src/commands/library.rs#L1002) tới [knowledge/term_index.rs](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/crates/ash-core/src/knowledge/term_index.rs#L757). `knowledge/TermInspectorCard.tsx` nhận kết quả để hiển thị. Đối chiếu [test từ Bàn học](https://github.com/nqquang1412/anesthesia-study-hub/blob/308c320a6a3daaa94377e308b3d512efbfe1883e/src/features/workbench/WorkbenchView.test.tsx#L3503) và giới hạn tra cứu khi thi.

**Cách duy trì.** Nếu menu đổi, cập nhật tên Windows, Android và điểm mở trong cùng PR. Nếu một tệp, lệnh hoặc test di chuyển, cập nhật đường dẫn tương ứng và giữ bằng chứng trên SHA được kiểm. Không tạo liên kết đến thư mục mới khi nó chỉ tồn tại trong phương án.

## Hai phương án đã đối chiếu · Chọn A theo nghiệp vụ

| Nơi cần tìm | A · Theo nghiệp vụ, đã chọn | B · Theo menu, để đối chiếu |
| - | - | - |
| OSCE và Sổ tay nếu tách trên giao diện | `features/resources/osce/` và `features/resources/handbook/` | `features/osce/` và `features/handbook/` |
| Danh mục, trình soạn dùng chung | Trong `features/resources/` khi chỉ hai phần con cùng dùng | Trong `modules/resources/`, hai màn hình gọi cùng một API |
| Studio và tra thuật ngữ | `features/studio/`, `features/knowledge/` là hai chức năng có người phụ trách riêng | Phần dùng lại chuyển vào `modules/studio/`, `modules/knowledge/`, màn hình gọi qua API hẹp |
| Khi đổi menu | Sửa cách nối màn hình và mục lục | Kiểm tra xem cấu trúc tệp và test còn phản ánh menu mới hay không |

**Lý do chọn A.** Học liệu quản lý cả OSCE lẫn Sổ tay, kể cả khi có hai mục trên menu. Studio và tra thuật ngữ vẫn có nơi riêng dù có thể mở từ nhiều màn hình. Đội phải duy trì bản đồ khi đổi tên hoặc đường dẫn. Số mục điều hướng, tên IPC và hành vi theo phiên bản thực thi.

## 2. Cây thư mục dự kiến theo nghiệp vụ

```text
anesthesia-study-hub/
├─ src/
│  ├─ main.tsx, App.tsx
│  ├─ app/                       ghép màn hình, điều hướng
│  ├─ features/                  nơi sở hữu từng chức năng
│  │  ├─ dashboard/              Hôm nay
│  │  ├─ workbench/              phiên học, thi, kết quả
│  │  ├─ library/                tủ sách, đọc và ghi chú
│  │  ├─ flashcards/             bộ thẻ, ôn tập
│  │  ├─ resources/              OSCE, Sổ tay, soạn học liệu
│  │  │  └─ {osce,handbook,editor}/  khi có logic riêng
│  │  ├─ studio/                 biên tập thẻ và ảnh
│  │  ├─ knowledge/              tra thuật ngữ, dẫn chứng
│  │  └─ settings/               tùy chọn, nhập và sao lưu
│  ├─ modules/                   logic nghiệp vụ có nhiều nơi dùng
│  ├─ components/                điều khiển UI dùng chung
│  ├─ lib/                       IPC, tiện ích, hợp đồng dùng chung
│  ├─ styles/                    token và thứ tự CSS toàn ứng dụng
│  └─ assets/                    tài nguyên đóng gói ngoại tuyến
├─ src-tauri/
│  ├─ src/{commands,runtime,protocols,platform}/
│  ├─ capabilities/, icons/, gen/android/
│  └─ Cargo.toml, build.rs, tauri.conf.json
├─ crates/{ash-core,ash-storage,ash-sync,ash-android-bridge}/
├─ scripts/{qa,design-system}/   giữ các lệnh vào ở scripts/
├─ docs/                         tài liệu sống và hồ sơ lịch sử
├─ .agents/{agents,rules,skills}/
├─ .githooks/, .github/, .cargo/
└─ README.md, AGENTS.md, các manifest và cấu hình gốc
```

Đây là cây rút gọn. `modules/`, `runtime/`, `scripts/design-system/` và các thư mục con mới chỉ hình thành khi chuyển được một chức năng cụ thể. Không tạo thư mục trống hoặc bắt mọi tính năng phải có số tầng giống nhau.

## 3. Frontend và quyền sở hữu mã dùng chung

**Hướng phụ thuộc đề xuất.** `App.tsx` và `app/` ghép màn hình. `features/` sở hữu hành vi nghiệp vụ. Nhiều tính năng có thể dùng một module chung. Các phần dùng chung không nhập ngược từ màn hình. `components/` dùng tiện ích `lib/` khi cần. Tách riêng kiểu dữ liệu khỏi module dựng giao diện để tránh tải cả màn hình khi chỉ cần một kiểu.

| Nhóm | Giữ tại tính năng | Phần có thể tách nếu cần |
| - | - | - |
| Bàn học | Câu đang làm, khóa thi, nộp bài và kết quả | `workbench/session/`, `workbench/exam/`, `workbench/evidence/`. Đồng hồ dùng chung đi vào `lib/useFocusStopwatch.ts`. |
| Thẻ ghi nhớ và Studio | Lịch ôn do Thẻ ghi nhớ quản lý. Studio giữ luồng chỉnh sửa. | `modules/cloze/` cho tạo thẻ điền khuyết, `modules/card-image/` cho công cụ ảnh. Tách dần, giữ nguyên xử lý ảnh và dữ liệu. |
| Thư viện và thuật ngữ | Thư viện giữ tủ sách và phiên đọc chính. Knowledge quản lý tra thuật ngữ. | `modules/pdf-reader/` chỉ khi tách được các phần xem lại dùng chung. Không tạo thêm phiên PDF hoặc đổi quyền truy cập. |
| Học liệu | Chạy trạm, Sổ tay, biên tập và trạng thái từng chế độ | Nếu #388 đã gộp, `modules/drug-reference/` có thể chứa phần tra và hiển thị dùng lại. Quyết định được xem lúc nào vẫn thuộc Bàn học. |
| Hôm nay và Cài đặt | Hôm nay ghép báo cáo. Cài đặt quản lý tùy chọn và đường vào đồng bộ. | Tách phần trình bày trước. Để riêng dịch vụ ghi, sao lưu, khôi phục và OAuth. |

**Dọn phụ thuộc ngược trước khi đặt luật.** Tại `81501c9`, sáu tệp ở `app/` nhận 63 import giá trị từ tính năng. `ConfirmDialog` có 18, `backStack` 15, `useModal` 14, `layout` 9, `screenPause` 6 và `readingFont` 1. Phân loại từng phần. Hợp đồng và hook trung lập có thể đi xuống `lib/`, điều khiển hiển thị dùng chung vào `components/`, phần ghép màn hình ở lại `app/`. Với state dùng chung, giữ một đối tượng duy nhất, tránh tạo hai ngăn xếp Back hoặc hai bộ theo dõi tạm dừng.

`lib/uiPrefs.ts` hiện nhập giá trị từ `app/layout.ts`, `library/pdfReadingTone.ts` và `workbench/studyPresets.ts`. Chuyển kiểu và mặc định thuần đến nơi dùng chung trước khi cấm phụ thuộc ngược. Giữ đường dẫn `lib/tauriApi.ts`, kiểu dữ liệu, giá trị mặc định và khóa lưu cũ. Kiểm tra luồng `legacy-prefs` không khởi tạo phiên học.

**CSS và kiểm thử.** Kiểm thử ở cạnh phần được kiểm tra. Chỉ đặt CSS riêng bên cạnh tính năng nếu không làm đổi thứ tự nạp. Giữ `styles/tokens.css`, `styles/testCss.ts`, lớp CSS chung và các biến thể Windows/Android. Rà đường dẫn trong `scripts/ds-source.mjs`, `ds-scale-check.mjs`, `ds-ratchet.mjs`, `storeWriteCoverage.test.ts` và `restoreErrors.test.ts` trước khi di chuyển.

## 4. Tauri, Rust và Android

Giữ 5 crate. `src-tauri` nhận IPC và kết nối nền tảng. `ash-core` giữ luật học, `ash-storage` giữ ranh giới lưu, `ash-sync` giữ giao thức đồng bộ và `ash-android-bridge` kết nối Kotlin. Mục tiêu là cùng một nghiệp vụ có tên dễ nhận ra giữa các tầng. Không ép mọi thư mục React phải có một crate tương ứng.

## Bản đồ 12 nhóm đăng ký tại 308c320

| Hiện tại | Đích đề xuất dưới `src-tauri/src/commands/` | Ràng buộc |
| - | - | - |
| `analytics`, `flashcards`, `studio`, `sync`, `ui_prefs` | Giữ tên tương ứng | Không đổi tên lệnh và quyền truy cập. |
| `resources`, `quick` | `resources/`, giữ `quick` nếu còn trong SHA nền | Nếu nền đã gỡ Tra nhanh thì không dựng lại. Giữ `resource_pin` nếu nền có. |
| `library`, `cross_book` | `library/`, `library/cross_book`, `knowledge/`, `qbank/preview` | Giữ tìm kiếm, giới hạn lúc thi và vòng đời PDF. |
| `study` | `study/{sessions,practice,srs}` và `qbank/filters` | Không đổi lịch ôn, đồng hồ thi, định dạng tham số hoặc lỗi. |
| `slice1` | `qbank/{read,import}`, `diagnostics`, `backup` | Tách lệnh chỉ đọc trước. Năm lệnh nhập và tám lệnh sao lưu cần đánh giá riêng. |
| `spike` | `window`, `android`, `library/legacy_pdf`, `diagnostics` | Tách theo công việc. Các tên IPC cũ được bảo toàn. |

**Trạng thái và hợp đồng.** Tách `runtime/` cho `AppState`, `DbManager` và dịch vụ nền chỉ sau khi làm rõ ai khởi động, dừng và phục hồi chúng. `restore_runtime.rs` hiện gọi ngược `cross_book::start` và `slice1::snapshot_db_for_auto_backup`. Cần tách dịch vụ dùng chung trước khi đổi đường dẫn. Không nới quyền hiển thị Rust để vượt lỗi biên dịch. Giữ `generate_handler!` và `restrict_legacy_ipc` ở `lib.rs`.

Kiểu nghiệp vụ ở crate sở hữu. Kiểu ghép dữ liệu gửi qua IPC ở cạnh lệnh. Cố định hợp đồng trước/sau bằng ví dụ dữ liệu giả, gồm `QBankStats` dạng camelCase, `FtsSearchHit` dạng snake_case và `entityKind` ở đầu vào. Đối chiếu danh sách lệnh theo SHA thực thi, không dùng một con số cho mọi phiên bản.

**Android và Windows.** Giữ `src-tauri/gen/android` có `MainActivity.kt`, `PdfTouchBridge.kt`. Giữ tên package, lớp plugin Kotlin, Gradle, `src-tauri/src/qbank_pin.rs`, capability và cấu hình đóng gói. Có thể ẩn `.tauri/tauri-api` và `gen/schemas` khỏi cây làm việc. Android vẫn kiểm hai ABI, `custom-protocol`, SAF, căn chỉnh 16 KiB và quyền. Windows kiểm bản Portable bằng hồ sơ QA riêng.

## 5. Script, CI và kiểm thử

| Phần | Cách tổ chức đề xuất | Cách kiểm chứng |
| - | - | - |
| `scripts/qa/` | Giữ `run-qa.ps1`, `run.mjs`, README, package và fixtures. Gom phần triển khai vào `android/`, `windows/`, `shared/`, `checks/`. | Rà các phép tính gốc qua `../..` trong `common.mjs`. Chạy `npm test --prefix scripts/qa` và `run-stability.ps1 -DryRun` với tham số theo README QA. |
| `scripts/ds-*` | Đưa phần triển khai vào `scripts/design-system/`. Giữ `ds-debt.json` ở đường dẫn cũ trong giai đoạn chuyển tiếp. | Cập nhật npm, kiểm thử catalogue và bộ lọc CI trong cùng PR. Chạy `npm run ds:check`, đối chiếu mốc nợ ở commit nền. |
| Đóng gói và phát hành | Giữ lệnh ở gốc `scripts/`, giữ `pdfium.lock.json` và chuỗi verify-slice. Chỉ gom helper khi có lợi ích cụ thể. | Kiểm `$PSScriptRoot`, khóa bộ nhớ đệm CI và tên test Rust gọi đích danh. Không ghi đè gói thật. |
| Kiểm thử công cụ đang ở `src/lib/` | Có thể gom `agentHooks`, `gitHooks`, `trackedSecretsGuard`, `vitestRunner` vào `tests/tooling/` sau khi thay bộ lọc. | `tsconfig.json` hiện chỉ bao gồm `src`. Cập nhật TS, CI, Vitest, đường dẫn fixture cùng lần. So danh sách test được tìm thấy. Loại bản sao QA trong `artifacts/` khỏi phát hiện test khi đã kiểm tra phạm vi. |

**Phạm vi kiểm tra.** Giữ `npm test -- --run`, biến `CI` và các lệnh Git hooks. Kiểm tra bộ lọc bằng các thay đổi riêng lẻ trong `scripts/qa/**`, `.agents/agents/**`, `docs/team/**`, thư mục được chuyển và chính cấu hình luật. Xác định job nào cần chạy cho từng nơi, bao gồm kiểm thử công cụ ngoài `src/`.

## Kiểm tra phụ thuộc trên GitHub Actions

**Đã chốt.** Cảnh báo trước, sau đó chặn vi phạm mới. Đề xuất dùng dependency-cruiser cho tệp TS/TSX của ứng dụng, báo cáo tệp kiểm thử và import kiểu riêng. Dùng CodeCharta cùng Archify để đánh giá kiến trúc theo đợt. Ranh giới IPC, Rust, Android, CSS và hành vi ngoại tuyến vẫn cần các kiểm tra riêng.

**Cách tích hợp đề xuất.** [Workflow đang dùng](https://github.com/nqquang1412/anesthesia-study-hub/blob/4102885d3849eab0245665e2becb3d7080729b01/.github/workflows/ci.yml#L134-L180) có Node 24, `npm ci` và đủ lịch sử Git. Khóa phiên bản công cụ trong môi trường phát triển. Đặt tên kiểm tra riêng, ví dụ `ASH Architecture`. Tạo kết quả cho mọi PR vào `main`. Chạy phân tích khi đổi mã, cấu hình TypeScript, luật, script, bộ lọc hoặc khóa dependency. Với thay đổi ngoài phạm vi, ghi lý do rõ ràng.

**Tránh bỏ sót.** Kết quả tổng hợp kiểm trạng thái bước lọc và phân tích ngay cả khi bước trước thất bại. Nếu bộ lọc lỗi hoặc bỏ qua bài cần chạy, báo không đủ bằng chứng. Khi đã bật chặn, kết quả này phải thất bại. GitHub có thể coi job bị bỏ qua là đạt. Xem [cách GitHub xử lý kiểm tra bắt buộc](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).

**Giới hạn hiện tại.** Kiểm tra chỉ đọc tại `4102885` trả về `protected=false`, không có quy tắc áp dụng hay danh sách kiểm tra bắt buộc trên `main`. Sau Cổng 2, đặt kiểm tra đã thử thành [điều kiện gộp trên GitHub](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) và xác minh tài khoản nào có quyền bỏ qua. Không tự thay đổi quyền quản trị, thêm quyền ghi cho workflow hoặc đẩy mã nguồn vào báo cáo công khai.

## 6. Tài liệu và đội AI

**Một nơi duy trì cho mỗi loại thông tin.** `README.md` chỉ đường, `docs/ARCHITECTURE.md` giữ mục lục thao tác và ranh giới, `docs/HANDOFF.md` chỉ ra mốc đang dùng, `docs/RUNBOOK.md` giữ lệnh, `docs/PRODUCT.md` giữ yêu cầu, `docs/DECISIONS.md` giữ quyết định, `CHANGELOG.md` giữ lịch sử phát hành, `AGENTS.md` quy định cách bắt đầu. Các hồ sơ `docs/team/` bổ sung cách phối hợp. Không tạo bản sao thứ hai của tám tài liệu sống.

**Ổn định điểm vào AI.** Giữ `.agents/agents/` cho 7 hồ sơ chuyên viên, `.agents/rules/` cho 3 quy tắc và `.agents/skills/` cho 6 quy trình gồm Tech Lead. Chỉ dẫn chuyên viên trỏ về tài liệu sở hữu thông tin. Ví dụ `TEAM_CHARTER.md` đang ghi 136 IPC, khác 154 ở mốc máy. Thay con số lặp bằng liên kết đến bản đồ đã kiểm tra. Giữ ranh giới người phê duyệt và người thực thi.

Giữ `.agents/hooks.json` gọi `../scripts/agent-hooks.mjs`, `.githooks/pre-commit` và `pre-push` gọi `scripts/git-hooks.mjs`. Bảo toàn LF và fixture. Rà `agentHooks.test.ts` cùng `gitHooks.test.ts` khi đổi liên kết, số lượng, frontmatter hoặc cấu trúc. Mọi thay đổi quyền hay mức tự động hóa cần xét Cổng 2.

**Tách góc nhìn khỏi vị trí lưu.** Giữ nguyên `docs/design/ui-v2.1/`, hồ sơ kiểm chứng, dữ liệu thực và `dist-portable/`. Có thể lọc khỏi Explorer. Không coi tệp bị ẩn là tệp có thể xóa. Công cụ khảo sát và báo cáo thô ở ngoài repo, chỉ lưu số liệu đã rà soát trong tài liệu cần duy trì.
