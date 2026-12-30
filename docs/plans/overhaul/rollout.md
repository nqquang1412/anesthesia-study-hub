# Phương án chia đợt, kiểm thử và hoàn tác

> Hồ sơ thiết kế ngày 29/12/2026. Các SHA, đường dẫn và trạng thái PR dưới đây thuộc thời điểm khảo sát. Xem [bản đồ hiện hành](../../ARCHITECTURE.md#7-tra-mã-nguồn-theo-màn-hình) và [bằng chứng nghiệm thu](https://github.com/nqquang1412/anesthesia-study-hub/issues/444).

Chủ dự án đã chọn thiết kế toàn bộ hệ thống trước khi di chuyển. Các đợt bên dưới là thứ tự đề xuất sau khi chốt thiết kế và có lệnh triển khai. Từng PR phải có thể hoàn tác độc lập.

## Nguyên tắc chia đợt

Giữ 8 nhóm nghiệp vụ ở frontend. Chốt hợp đồng dùng chung trước khi chuyển tệp và để người đọc đi từ tên màn hình tới nghiệp vụ. Đề xuất giữ 5 crate hiện có và các đường dẫn quan trọng với đóng gói, IPC, dữ liệu và hồ sơ lịch sử.

| Khi cần làm gì | Điểm bắt đầu | Ranh giới |
| - | - | - |
| Thay điều hướng, palette, hộp thoại toàn app | `src/app/` | Điều phối màn hình. Tránh để hook dùng chung phải nhập từ một màn hình. |
| Sửa riêng một thao tác học | `src/features/<tính năng>/` | Đặt hook, CSS và test riêng cạnh tính năng. Chưa đổi thứ tự nạp CSS toàn app. |
| Dùng lại điều khiển hoặc logic | `src/components/` cho UI, `src/lib/` cho tiện ích, `src/modules/` cho nghiệp vụ dùng lại | Chỉ tách nếu có bên dùng rõ ràng và module mới không nhập ngược từ tính năng. |
| Theo dấu một lệnh | TypeScript → `src-tauri/src/lib.rs` → `commands/` → crate | Đọc theo tên IPC. Giữ `src/lib/tauriApi.ts` làm đường dẫn hiện có của các nơi đang dùng. |
| Xử lý nghiệp vụ | `crates/ash-core/src/` | Tách vai trò lưu trữ, đồng bộ, plugin Android vào các crate hiện có. |
| Dựng gói, QA, tài liệu | `scripts/`, `scripts/qa/`, `docs/` | Giữ nguyên bằng chứng UI v2.1, script đang được CI gọi và mã Kotlin viết tay dưới `gen/android`. |

## Đợt 0 · Chốt phiên bản và giúp tìm mã

**Đầu ra.** Bản đồ theo màn hình bao phủ cả 8 nhóm, gồm tên trên Windows và Android, thao tác, nơi sở hữu trạng thái, nơi gọi IPC, nơi đăng ký, hàm Rust và test. Đề xuất đặt trong `docs/ARCHITECTURE.md` với liên kết từ README. Đối chiếu `docs/HANDOFF.md` với phiên bản đã chọn.

1. Kiểm tra trạng thái #386 và #388, cả đích đọc và ghi của kho `anesthesia-study-hub`, rồi lấy SHA của `main` đã chọn. Đo lại trên bản sao lọc cùng cách. Ghi riêng số lệnh, số cạnh giữa tính năng, vòng có và không có kiểu. Nếu một PR còn mở, tránh chạm vùng chồng lấn.

2. Lần theo ba thao tác là tạo phiên học, lấy thẻ đến hạn và tra thuật ngữ. Phân biệt tạo phiên, luyện nháp và mở lại. Khi tra thuật ngữ, chỉ ra cả `workbench/useWorkbenchEvidence.ts`, `knowledge/TermInspectorCard.tsx` và nơi xử lý trong `commands/library.rs`. Ghi đường đi của tài nguyên `ashpdf` và `ashmedia` riêng với IPC.

3. Đối chiếu `AppShell.tsx`, `App.tsx`, lời gọi thực tế, `tauriApi.ts` và `generate_handler!` trên cùng SHA. `Resources.tsx` dùng `request` cho `resource_list`, nên rà trực tiếp cả bên ngoài `tauriApi.ts`. Nếu bản nền chứa #386 thì loại Tra nhanh khỏi mục lục hiện hành. Mọi PR chuyển tệp cập nhật liên kết và test cùng lúc.

**Đạt khi** một người chưa biết repo tìm được màn hình, nơi gọi, nơi xử lý và test của cả ba tình huống bằng mục lục. Thay đổi chỉ gồm tài liệu. Có thể hoàn tác riêng PR tài liệu.

## Đợt 0B · Khóa đường dẫn và sửa phạm vi kiểm tra

**QA và Tech Lead** lập danh sách tệp mà kiểm thử, lệnh đóng gói, agent và CI đang đọc. Với từng đường dẫn cũ, ghi nơi gọi, đích mới, cách kiểm chứng và thay đổi cần đi cùng. Bắt đầu thử với thay đổi chỉ chạm tài liệu đội hoặc một hồ sơ AI để xác nhận test liên quan có chạy. Nếu đổi quyền tự động hóa, phải xét Cổng 2 trước.

**Đạt khi** bộ kiểm thử phát hiện cùng tập bài trước và sau di chuyển, không thu nhầm bản sao QA. Kiểm tra Git hooks và bộ đóng gói bằng fixture. Nếu sai, hoàn tác PR bộ lọc, giữ nguyên đường dẫn cũ.

**Thử cảnh báo sớm.** Từ đợt 0, QA đo cục bộ bằng dependency-cruiser. Sau khi được phép, đưa báo cáo vào CI trong một PR riêng ở đợt 0B. Báo thay đổi trên mã ứng dụng tách khỏi test. Giữ báo cáo thô tại máy. Chỉ ghi tên luật, đường dẫn, SHA, số liệu và cách sửa đã rà soát trong CI. Ghi lại thời gian chạy và các lần báo sai.

**Mốc so sánh.** Với PR, so SHA nền với SHA đầu nhánh của PR, ghi riêng SHA gộp thử nếu workflow dùng nó. Đo cùng phạm vi, công cụ và bộ luật được kiểm soát. Khi đẩy lên `main`, dùng SHA trước và sau để theo dõi. Chạy thủ công cần chỉ định mốc, nếu thiếu thì ghi nhận số liệu tại một phiên bản. Không lấy đồ thị rỗng làm nền.

## Đợt 1 · Tách đồng hồ dùng chung

**Trước** — `FlashcardsView.tsx` đi vào `features/workbench/useFocusStopwatch.ts`, trong khi `useWorkbenchSession.ts` gọi cùng hook từ bên trong Workbench. Hai chức năng học phụ thuộc nhau để làm một việc chung.

**Sau khi được duyệt** — Cả hai cùng dùng `src/lib/useFocusStopwatch.ts`. Chuyển test cùng hook, sửa hai import tại nơi gọi và đường dẫn kiểu `StudySessionStatus` trong hook. Giữ nguyên mã tính, thời điểm đặt lại và dữ liệu IPC. Không đổi cấu trúc Workbench hoặc Flashcards trong PR này.

| Trường hợp | Kết quả phải giữ |
| - | - |
| Dùng 4 giây, tài liệu chuyển sang ẩn, hiện lại và dùng 2,5 giây | Đồng hồ giả cho 6.500 ms. Thời gian ẩn không cộng. Trần vẫn là 300.000 ms. |
| Đang thi, thu nhỏ Windows hoặc về Home trên Android | Kiểm tra `visibilitychange` thực. Thời gian tập trung dừng khi ẩn. Đồng hồ thi UTC tiếp tục chạy. |
| Khóa hoặc nộp câu, đổi thẻ, chấm, mở hộp thoại | Kiểm tra quy tắc từng màn hình và payload IPC bằng dữ liệu giả trước và sau. |
| So đồ thị cùng cấu hình | `flashcards → workbench` giảm từ 3 xuống 2 import giá trị. Không có vòng giá trị mới. Không tăng import từ `lib` vào `features`. |

**Xác minh** bằng test hook, Flashcards, Workbench, TypeScript, Vitest, build và kiểm tra ngoại tuyến. Ghi riêng kết quả Windows, AVD và thiết bị thật. Nếu sai thời gian hoặc payload, hoàn tác riêng PR di chuyển hook rồi đo lại.

## Đợt 2 · Xử lý hai import còn lại

Chỉ thực hiện nếu đợt 1 giữ nguyên hành vi. Tách `formatDueDateTimeVi`, `formatDueDateVi`, `RATING_LABELS_VI` và `codeToRating` khỏi `WorkbenchFsrsBar.tsx` và `workbenchHelpers.ts` khi đã kiểm tra mọi nơi gọi. Đề xuất đặt phần logic thuần dùng chung ở `src/lib/reviewFormatting.ts`. Không thay đổi thuật toán FSRS.

**Đạt khi** `reviewFeedback.ts` không còn nhập Workbench, số cạnh chiều này từ 2 xuống 0 và không phát sinh vòng giá trị. So cùng dữ liệu giả ở ranh giới ngày, múi giờ và từng mức chấm. Đối chiếu nhãn tiếng Việt, thao tác vuốt và kết quả chấm thẻ. Giữ nguyên chiều Workbench dùng chức năng tạo thẻ. Hoàn tác riêng PR định dạng nếu khác kết quả.

## Đợt 2B · Tách quan hệ ngược trước khi chia màn hình

**Frontend và QA** xử lý theo từng nhóm. Đầu tiên tách kiểu và giá trị mặc định của `uiPrefs`, sau đó xem xét hợp đồng hộp thoại, Back, modal, layout, tạm dừng và phông đọc. Mỗi lần chuyển giữ đường dẫn nhập cũ trong giai đoạn chuyển tiếp nếu còn nơi dùng. Không tạo hai phiên bản state.

**Đạt khi** không tăng vòng giá trị, số liên kết ngược thực tế giảm và các chức năng Back, modal, thay theme, đổi phông đọc, xoay màn hình, tạm dừng và gõ tiếng Việt giữ đúng hành vi. Chạy từng nhóm kiểm thử trước khi bỏ đường dẫn cũ. Hoàn tác nhóm gây sai hành vi.

## Đợt 3 · Giảm độ phức tạp ở nơi thường sửa

Đánh giá riêng `useWorkbenchSession.ts` và `FlashcardsView.tsx`. Chọn một hành vi một lần, ví dụ lấy hàng đợi thẻ đến hạn, rồi viết kiểm thử đặc tả hành vi hiện tại trước khi tách. Giữ một nơi sở hữu trạng thái đang học, quy tắc bỏ phản hồi cũ khi đổi kho và xử lý lỗi. Không dùng số dòng làm mục tiêu duy nhất.

**Đạt khi** bộ test hàng đợi bao phủ tải rỗng, đổi bộ thẻ trong lúc chờ, lỗi và thử lại. So cùng hàm và các phần đã tách bằng cùng phiên bản công cụ. Kiểm tra không tăng lệnh IPC, không phát sinh vòng mới, không thay đổi phím tắt khi gõ tiếng Việt. Nếu cần đụng quy tắc an toàn bộ gõ hoặc cơ chế khôi phục dữ liệu thì dừng phần đó để xét Cổng 2.

## Đợt 3B · Chia nhỏ bên trong từng nhóm nghiệp vụ

Giữ `features/resources/` làm nơi vào chung. Tách riêng `osce/`, `handbook/` và `editor/` khi mỗi phần đã có logic và test riêng. Giữ dữ liệu danh mục dùng chung ở cấp `resources/`. Nếu bản nền đã tách menu, cả hai dòng OSCE và Sổ tay vẫn trỏ về nhóm này. Giữ nguyên mã điều hướng, liên kết vào ứng dụng và cách quay lại.

Với mã có #388, kiểm tra thi nghiêm không gọi `resource_list`, không hiển thị gợi ý thuốc, còn chế độ Gia sư cho xem sau khi trả lời. So trạng thái bản nháp, cuộn, lịch sử Back và cửa sổ xoay ngang/dọc. Nếu nền chưa có luồng này, giữ nguyên hành vi đang có. Tiếp theo thử từng phần Cloze, công cụ ảnh, PDF theo mức dùng lại thật. Đạt khi có một nơi sở hữu mỗi state và không nhân đôi đường gọi. Hoàn tác riêng từng chức năng.

## Đợt 4 · Thử tách nhóm lệnh Rust chỉ đọc

Khi các thay đổi chạm `commands/mod.rs` và `lib.rs` đã ổn định, thử tách `qbank_get_stats`, `qbank_search_fts` và helper `search_fts_blocking` từ `slice1.rs` sang `commands/qbank.rs`. Nếu sau đó tách thành nhiều tệp, chuyển module này thành `commands/qbank/mod.rs` và `commands/qbank/read.rs` trong cùng PR, tránh giữ hai điểm vào cùng tên. Cập nhật module và test ở `library.rs`, `study.rs`. Giữ `generate_handler!` tại chỗ vì kiểm thử đọc chính mã nguồn.

**Đạt khi** tập tên IPC đúng theo SHA nền, cấu trúc tham số, kiểu trả về và lỗi không đổi. Kiểm tra cả trường hợp lọc khi thi, tìm không chỉ định loại, kết quả thư viện, giới hạn trả về và khóa cửa sổ `legacy-prefs`. Chạy cả Vitest vì một số bài đọc đường dẫn Rust trực tiếp. Nếu có chênh lệch, hoàn tác trọn PR lệnh chỉ đọc.

Không gộp việc này với 5 lệnh chọn hoặc nhập ZIP, 8 lệnh sao lưu, `spike.rs`, `DbManager`, OAuth hoặc Android SAF. Tách các vùng nhạy cảm cần đề xuất và đánh giá riêng. `SyncAndBackupPanel.tsx` có độ phức tạp cao nhưng rủi ro dữ liệu khiến nó không phù hợp để thử đầu tiên.

## Đợt 4B · Mở rộng phân nhóm lệnh và kiểm tra nền tảng

**Rust và QA** tách nhóm xem trước và lọc QBank tiếp sau hai lệnh chỉ đọc. Rà `commands/library.rs`, `study.rs` và kiểm tra điều kiện thi. Sau đó mới xét năm lệnh nhập ZIP và vòng đời tệp tạm. Tách việc đọc ZIP, chọn hoặc hủy bằng Windows và Android SAF khỏi việc thay đổi đường dẫn lưu.

Xem riêng phương án tách `runtime/`, dịch vụ tìm xuyên sách và trạng thái khôi phục. Ghi nhận phụ thuộc hai chiều và đường dừng worker trước khi đổi quyền sở hữu. Các thay đổi kiến trúc tổng thể hoặc dịch vụ nhạy cảm có hồ sơ Cổng 2 riêng. Phép đo đạt khi hợp đồng IPC trùng nền, công việc nền dừng đúng lúc và ứng dụng QA mở lại được trên cả hai nền tảng. Nếu sai, hoàn tác toàn bộ thay đổi sở hữu liên quan trong đúng PR.

## Đợt 5 · Công cụ, tài liệu và AI Agent

**QA** tách từng nhóm kiểm thử script trước, giữ điểm chạy PowerShell và package độc lập. Đưa công cụ thiết kế sang thư mục riêng trong một PR khác. Duy trì mốc nợ hiện tại. Xác nhận `npm test --prefix scripts/qa`, chạy khô kiểm tra độ ổn định và `npm run ds:check`. Chỉ thay vị trí test công cụ khi TS, Vitest và CI đều nhìn thấy đường dẫn mới.

**Tech Lead và người đánh giá độc lập** rà các liên kết giữa README, tài liệu kiến trúc, quy tắc, hồ sơ chuyên viên và hướng dẫn. Kiểm tra tệp quy định số hồ sơ, quyền hook, điểm gọi pre-commit và pre-push, cùng tình huống thiếu quyết định PO. Mọi kiểm tra chạy bằng fixture hoặc chế độ khô, không phát hành và không thử đẩy lên main. Có thể hoàn tác độc lập thay đổi tài liệu, script QA, thiết kế và bộ lọc CI.

## Đợt 6 · Chuyển từng luật từ cảnh báo sang bắt buộc

**Quyết định của chủ dự án.** Cảnh báo trước, sau đó chặn vi phạm mới. Đề xuất hai luật đầu là không tạo vòng import giá trị mới và không khôi phục chiều `flashcards → workbench` sau khi đợt 2 đã đưa nó về 0. Chỉ đưa luật vào chế độ chặn khi đủ bằng chứng cho luật đó.

**Cách xác định vi phạm mới.** So theo mã luật và cặp tệp nguồn, đích. Với vòng, kiểm tra các cạnh tạo vòng trên từng bản. Chuẩn hóa đổi tên thuần túy và rà trường hợp tách tệp dễ gây báo nhầm. Xóa một vi phạm cũ không bù cho việc thêm vi phạm khác. Ngoại lệ cần nêu rõ đường dẫn, lý do, người chịu trách nhiệm và mốc xem lại.

| Ca thử | Lúc cảnh báo | Khi luật đã bắt buộc |
| - | - | - |
| Tạo vòng import giá trị giữa hai tệp trước đó không có vòng | Ghi chuỗi tệp và cạnh mới | Chặn |
| Đưa lại import từ Thẻ ghi nhớ sang Bàn học sau đợt 2 | Ghi đúng hai tệp | Chặn |
| Xóa một phụ thuộc bị cấm, thêm một phụ thuộc bị cấm khác | Ghi riêng chỗ thêm và bỏ | Chặn chỗ thêm |
| Chỉ còn 7 cảnh báo chứa cạnh kiểu như bốn mốc đã đo | Báo riêng | Cho qua luật này |
| Quan hệ hợp lệ giữa Bàn học và Học liệu như phần thay đổi từ #386 đến #388 | Rà 5 import giá trị mới | Cho qua nếu không phạm luật đã duyệt |
| PR đổi tên tệp thuần túy hoặc chỉ sửa tài liệu ngoài phạm vi | Kiểm việc nhận diện thay đổi | Cho qua khi đã xác minh |
| PR thiếu SHA nền, lỗi phân tích hoặc bỏ sót job cần chạy | Báo thiếu kết quả | Chặn đến khi đo được |

**Tiêu chí chuyển chế độ đề xuất.** QA chạy các ca trên, so lại bốn mốc đã đo và kiểm tra ít nhất một PR thật có thay đổi frontend ở chế độ cảnh báo. Tech Lead rà từng trường hợp khác dự kiến. Chỉ bật luật khi không còn báo sai hoặc bỏ sót chưa giải thích, kết quả lặp lại được và có phương án hoàn tác.

**Chứng minh GitHub chặn gộp.** Lưu cấu hình trước khi đổi. Xác nhận kiểm tra đã chạy thành công trong kho trong 7 ngày gần nhất theo [hướng dẫn GitHub](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks). Sau chấp thuận Cổng 2 đúng phạm vi, đặt kiểm tra đó thành điều kiện bắt buộc cho `main`. Dùng PR thử không gộp để xác nhận vi phạm bị chặn và bản sửa qua được kiểm tra. Xác minh tài khoản nào có thể bỏ qua quy tắc. Nếu chưa xác minh được, ghi rõ mới chỉ kiểm soát theo quy trình.

**Hoàn tác.** Nếu luật báo sai, lưu ca tái hiện. Đưa riêng luật đó về cảnh báo qua quy trình được duyệt, kiểm tra lại PR bị ảnh hưởng và chạy lại các ca thử. Nếu cấu hình GitHub gây kẹt, khôi phục phần đã đổi theo chấp thuận của chủ dự án. Giữ các kiểm tra hiện có, không gộp tắt và không xóa lịch sử.

## Nghiệm thu và hoàn tác xuyên suốt

Mỗi thay đổi bắt đầu bằng Issue thật, nhánh riêng từ `main` của `anesthesia-study-hub` và PR liên kết `Closes #<ID>`. Các đợt phụ thuộc làm nối tiếp. Giữ dữ liệu thật, Schema v1, định dạng đồng bộ, non-CDS, Zero-PHI, đóng gói Windows và Android, bộ gõ và ngoại tuyến. Đối chiếu quyết định Cổng 1 nếu có tính năng và xin chủ dự án duyệt phần thuộc Cổng 2 trước khi thực hiện.

- Frontend dùng `npx tsc --noEmit`, `npm test -- --run` qua launcher hiện có và `npm run build`. Kiểm tra `Assert-DistOfflineOnly` theo RUNBOOK.

- Rust dùng `cargo test --workspace --locked` và `cargo clippy --workspace --locked --all-targets -- -D warnings`. Chạy kiểm thử liên tầng dù bộ lọc CI bỏ qua.

- Kiểm tra tệp cấm, Gitleaks và rà thủ công bằng chứng. Dùng hồ sơ QA cô lập. Tách kết quả CI, giả lập và thiết bị thật. Trước khi gộp cần CI xanh, đánh giá độc lập và Tech Lead duyệt đúng SHA cuối. Nếu SHA đổi phải chạy và duyệt lại. Người viết mã không tự duyệt.

- Hoàn tác theo từng PR bằng commit đảo thay đổi trên nhánh riêng. Không khôi phục cả thư mục làm việc, không ghi đè dữ liệu cá nhân, không sửa lịch sử Git.
