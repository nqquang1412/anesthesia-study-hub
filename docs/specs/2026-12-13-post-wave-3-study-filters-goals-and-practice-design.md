# Sau Wave 3 — Bộ lọc QBank, mục tiêu ôn và luyện nháp

Ngày 13/12/2026 · [Lộ trình UI v2](../design/2026-12-12-ui-v2-design-system-and-rollout-plan.md) · [Mockup 06 và 07](../design/mockups-v2/README.md) · [Bàn giao](../HANDOFF.md)

**Trạng thái** — PO duyệt ngày 13/12/2026 sau khi đối chiếu mã nguồn tại `a3e86fa`. Đã triển khai cả ba phần trên nhánh `codex/post-wave-3-study`. Xem phạm vi kiểm thử và giới hạn ở [HANDOFF](../HANDOFF.md).

## 1. Phạm vi quyết định

PO đã tách ba yêu cầu khỏi Wave 1–3. Giữ SQLite Schema v1 (`user_version = 1`), các `question_revisions` bất biến, học ngoại tuyến và nguyên tắc `non-CDS`. Không sửa thuật toán FSRS-5. Phạm vi phê duyệt gồm các lệnh IPC ở Mục 2 và 4.

| Người học cần biết | Tại Wave 3 | Hành vi đã duyệt |
| --- | --- | --- |
| Bộ lọc này khớp bao nhiêu câu? | [Thiết lập phiên](../../src/features/workbench/StudySetupPanel.tsx) dùng số nhỏ hơn giữa tổng nhóm và tổng chuyên đề làm giới hạn trên | Đếm giao trên Rust, thêm nhóm “Đã thành thạo” và cho chọn bài |
| Ngày nào có quá nhiều mục cần ôn? | [Tổng quan](../../src/features/dashboard/DashboardView.tsx) có dự báo 7 ngày, chưa có mục tiêu | So từng ngày với mục tiêu người học đặt |
| Có thể làm thử mà giữ nguyên lịch ôn không? | Tutor và Exam đều ghi lượt làm và lịch ôn khi chấm | Tách phiên nháp khỏi lịch sử chính thức ngay từ khi tạo |

## 2. Bộ lọc và số câu khớp

### 2.1. Một định nghĩa thành thạo

Dùng cùng quy tắc với [Tổng quan](../../crates/ash-core/src/analytics/dashboard.rs). Với mỗi `question_heads` đang `active`, chỉ xét `answer_attempts` của chính `question_id` và `active_revision_id`. Lấy tối đa hai lượt theo `submitted_epoch_ms DESC, id DESC` trên máy đang truy vấn. Không đòi hỏi hai phiên khác nhau hoặc ngưỡng stability của FSRS.

| Lượt mới nhất | Lượt kế trước | Phân loại |
| --- | --- | --- |
| Chưa có | — | `unseen` |
| Sai hoặc bỏ trống khi chấm Exam | Bất kỳ | `needsReview` |
| Đúng | Chưa có, sai hoặc bỏ trống | `learning` |
| Đúng | Đúng | `mastered` |

Một câu Exam bỏ trống đã chấm có `is_correct = 0`. Một câu Tutor chưa nộp chưa tạo lượt. Lượt Tutor đã chấm vẫn được xét dù sau đó bỏ phiên. Đổi revision khiến câu được đánh giá lại theo lịch sử của revision mới. Nếu hai lượt trùng thời điểm, `id` là khóa cục bộ, vì vậy cần so với Tổng quan trên cùng máy và cùng dữ liệu. Không hứa hai máy có cùng thứ tự khi nhập các lượt trùng giờ theo thứ tự khác nhau.

Giữ nguyên các điều kiện trong [bộ chọn phiên](../../crates/ash-core/src/qbank/session.rs). Người học chọn một nhóm. Các nhóm có thể giao nhau.

| `pool` | Điều kiện ngoài yêu cầu câu đang hoạt động |
| --- | --- |
| `all` | Không lọc thêm |
| `unanswered` | Chưa có lượt nào chọn đáp án trên câu này, kể cả revision cũ |
| `dueSrs` | Có thẻ QBank chưa tạm dừng và `due_epoch_ms <= nowMs` |
| `incorrect` | Lượt mới nhất theo câu có `is_correct = 0`, kể cả bỏ trống |
| `flagged` | Có cờ trong phiên đang làm hoặc tạm dừng, hoặc lượt mới nhất theo câu có cờ |
| `mastered` | Hai lượt đúng theo quy tắc ở trên |

### 2.2. Hợp đồng dữ liệu

Mở rộng `QuestionPoolFilter` trong [Rust](../../crates/ash-core/src/qbank/session.rs) và [TypeScript](../../src/lib/tauriApi.ts) bằng `mastered`. Bổ sung `masteredCount` cho `qbank_get_filter_catalog`, tính trên toàn kho đang hoạt động. Các số cạnh nhóm và chuyên đề vẫn là tổng riêng. Chỉ dòng “Khớp bộ lọc” hiển thị giao.

Thêm lệnh chỉ đọc `qbank_count_matching_questions({ input })` trong [nhóm lệnh học](../../src-tauri/src/commands/study.rs). Ví dụ dưới đây dùng ID minh họa.

```json
{
  "input": {
    "pool": "mastered",
    "moduleExternalIds": ["M1"],
    "lessonExternalIds": ["L1", "L2"],
    "difficulties": [3, 4]
  }
}
```

```json
{ "matchedCount": 7, "asOfEpochMs": 1797120000000 }
```

- Chuẩn hóa chung với `study_create_session`. Thiếu nhóm mặc định `all`, thiếu mảng hoặc mảng rỗng bỏ điều kiện đó. Cắt khoảng trắng và loại ID trùng. Báo lỗi nếu ID rỗng sau khi cắt, nhóm lạ hoặc độ khó ngoài số nguyên 1–5. Không tự loại ID không còn trong kho để biến giới hạn thành “Tất cả”.
- Trong mỗi mảng lấy hợp, giữa nhóm, chuyên đề, bài và độ khó lấy giao. Dùng đúng các phép nối theo release và revision đang hoạt động của lệnh tạo. Đếm mỗi `question_id` một lần, kể cả khi có nhiều lượt hoặc cờ. Không trả ID, nội dung hay đáp án. Giữ ngữ nghĩa lọc theo external ID hiện có, không bổ sung bộ lọc nguồn.
- Dùng chung phần dựng điều kiện và tham số SQL cho truy vấn đếm và lấy ứng viên. Rust lấy thời gian một lần cho mỗi lệnh. Truy vấn đếm dùng một ảnh chụp đọc, trả 0 khi không khớp, không tạo phiên, không trộn và không kích hoạt chấm bài. Không tải toàn bộ đề sang WebView để đếm.
- `matchedCount` là số nguyên không âm **trước giới hạn**. `asOfEpochMs` là thời điểm Rust dùng để xét hạn, tính bằng mili giây UTC. Khi tạo, Rust lọc lại trong giao dịch ghi, ghim revision và trả `session.totalItems` thực tế. Không giữ khóa DB khi chờ người học. Hiển thị số câu thực lấy ở đầu phiên. Chênh lệch có thể do giới hạn, cách gom ca hoặc dữ liệu đã thay đổi. Nếu hết câu, trả `NoMatchingQuestions`, giữ lựa chọn và đếm lại.

### 2.3. Ca tuần tự, giao diện và mẫu

Giữ `select_session_items` như hiện tại. Lọc trước khi gom ca. Bật `keepCaseOrder` thì gom các bước **đã khớp** theo `case_revision_id`, sắp theo `step_ordinal` và khóa các bước sau cho tới khi chốt bước trước trong tập đã chọn. Nếu chỉ khớp bước 1 và 3 thì không thêm bước 2. Cho biết bộ lọc có thể chỉ lấy một phần ca. Tắt tùy chọn này thì mỗi câu là một đơn vị. Khi trộn, trộn các đơn vị.

| Các đơn vị theo thứ tự xét | Giới hạn | Khớp | Thực lấy khi giữ ca |
| --- | --- | --- | --- |
| Ca 4 bước, 1 câu lẻ | 3 | 5 | 4, vì luôn lấy đơn vị đầu |
| Ca 2 bước, ca 3 bước, 1 câu lẻ | 4 | 6 | 3, vì bỏ qua ca không vừa rồi thử câu lẻ |
| Ca 2 bước, ca 3 bước, 1 câu lẻ | `null` | 6 | 6 |

Hiển thị “Khớp 6 câu · Yêu cầu 4 câu” và chú thích về ca khi cần. Không dự đoán số cuối sau trộn. Khi số khớp nhỏ hơn yêu cầu, cho phép bắt đầu với số hiện có nếu lớn hơn 0. Giữ lối ôn nhanh tối đa 20 MCQ và hành vi `questionLimit: null`.

- Thêm chọn bài theo danh mục chuyên đề. Giữ bộ lọc bài qua [luồng mở phiên](../../src/features/workbench/useWorkbenchSession.ts), chuyển Tutor/Exam, lưu và áp dụng mẫu. Nếu đổi chuyên đề khiến bài đã chọn không còn hợp lệ, chỉ rõ bài cần bỏ hoặc chọn lại trước khi bắt đầu.
- Chỉ đếm khi điều kiện lọc thay đổi hoặc khi cần làm mới dữ liệu, chẳng hạn sau nhập kho, đồng bộ, quay lại màn hình hoặc thay đổi lịch ôn. Gắn số thứ tự yêu cầu, bỏ phản hồi cũ kể cả lỗi. Trong lúc chờ, ẩn số cũ. Khi lỗi cho thử lại, không hiển thị 0 giả. Với giao diện mới, chỉ bật bắt đầu khi lần đếm hiện hành thành công, lớn hơn 0 và thiết lập hợp lệ.
- [Mẫu v1](../../src/features/workbench/studyPresets.ts) ở Wave 3 chưa lưu bài và bộ kiểm tra chỉ nhận năm nhóm. Giữ khóa `ash.study.customPresets.v1` cho mẫu tương thích. Lưu mẫu dùng bài hoặc `mastered` ở khóa riêng `ash.study.customPresets.v2`, hợp nhất danh sách theo ID, không ghi đè mẫu v1 bằng trường mà bản cũ sẽ bỏ qua. Khi thiếu lệnh mới, ẩn tùy chọn mới và giữ cách báo giới hạn trên của Wave 2 cho lựa chọn cũ. Không đổi ngầm `mastered` thành `all`.

## 3. Mục tiêu ôn trên Tổng quan

**Quy tắc đã duyệt** — Đặt riêng theo thiết bị, dùng làm ngưỡng cảnh báo tải dự kiến cho cả bảy ngày. Không thay đổi lịch ôn, giới hạn lượt làm hoặc đo tiến độ đã hoàn thành.

- Cạnh biểu đồ có “Đặt mục tiêu”, sau khi đặt có “Sửa” và “Bỏ mục tiêu”. Nhập số nguyên dương theo đơn vị **mục/ngày**, một MCQ hoặc một flashcard tính là một mục. Chỉ nhận chữ số thập phân sau khi bỏ khoảng trắng hai đầu, kiểm tra `Number.isSafeInteger` và lớn hơn 0. Từ chối rỗng, 0, âm, số lẻ và dạng số mũ. Hủy giữ giá trị cũ.
- Lưu số nguyên dưới dạng chuỗi tại `localStorage["ash.dashboard.dailyReviewGoal.v1"]` cùng phạm vi WebView với tùy chọn hiển thị. Bỏ mục tiêu thì xóa khóa. Thiếu, đọc lỗi hoặc dữ liệu hỏng tương đương chưa đặt. Nếu ghi hay xóa lỗi, giữ trạng thái trước thao tác và báo “Không thể lưu mục tiêu trên thiết bị này”. Không ghi vào DB, bản sao lưu hay Drive. Đổi thiết bị hoặc xóa dữ liệu WebView có thể làm mất tùy chọn.
- Dùng `dashboard_get_snapshot` hiện có. Với từng phần tử `forecast7d`, so `totalDue = qbankDue + flashcardDue` với mục tiêu. Chỉ cảnh báo khi **lớn hơn**. Hiển thị số vượt bằng chữ, ví dụ “Vượt 3 mục”, kèm dấu nhấn Terracotta đủ tương phản. Không chỉ dựa vào màu. Chưa đặt thì giữ biểu đồ như Wave 2.
- Ngày 0 chứa toàn bộ mục đến hạn trước cuối ngày địa phương, kể cả những mục chưa đến giờ hôm nay và các mục quá hạn từ ngày trước. `forecastOverdueCount` là phần đã nằm trong ngày 0. Hàng đợi `queue.totalDueCount` chỉ tính đến thời điểm hiện tại. Không dùng hàng đợi thay dự báo, không cộng lại số quá hạn, không lấy hoạt động từ heatmap để trừ.
- Giữ quy tắc [dự báo Rust](../../crates/ash-core/src/analytics/dashboard.rs) loại thẻ tạm dừng, câu ngừng hoạt động và flashcard hoặc bộ thẻ đã xóa. Dùng ngày và `tzOffsetMinutes` của snapshot. Lấy lại snapshot khi sang ngày, đổi offset hoặc trở lại ứng dụng sau khi học. Nếu tải lỗi, hiện trạng thái thử lại, không suy diễn số 0. Đổi mục tiêu chỉ cần tính lại trên snapshot hợp lệ.

**Ví dụ.** Đặt 20 mục/ngày. Hôm nay có 15 MCQ và 8 thẻ, trong đó 5 mục quá hạn. Tổng là 23, hiển thị “Vượt 3 mục” và “Trong đó 5 mục quá hạn”. Ngày mai có 20 thì không cảnh báo. Số vượt có thể giảm sau khi ôn và lịch được cập nhật.

## 4. Luyện nháp QBank

### 4.1. Ranh giới ghi dữ liệu

[Phiên chính thức](../../crates/ash-core/src/qbank/session.rs) ghi `answer_attempts`, tạo hoặc lấy thẻ rồi gọi `record_srs_review_in_tx` khi chấm. [Kho SRS](../../crates/ash-core/src/srs/store.rs) còn xử lý đổi mức đánh giá. Kết thúc hoặc bỏ phiên có thể phát `qbank/session_completed`. [Backfill](../../crates/ash-sync/src/backfill.rs) quét lại các phiên đã chốt và nhật ký ôn, kể cả khi đồng bộ chỉ được bật về sau. Vì thế, chỉ bỏ lời gọi cập nhật FSRS hoặc chỉ chặn outbox lúc nộp đều không đủ.

**Quy tắc đã duyệt** — Một phiên nháp trong bộ nhớ Rust của tiến trình, đọc kho chính để chọn câu và ghim ID revision. Chỉ nạp nội dung cần hiển thị. Không sao chép toàn bộ QBank, ảnh hoặc PDF vào bộ nhớ. Khi khôi phục hoặc thay kho, hủy phiên nháp trước khi thay kết nối, không gắn lại ID cũ vào dữ liệu mới.

Trên Thiết lập phiên, mặc định “Học và cập nhật FSRS”. Chọn “Luyện nháp” riêng cho lần bắt đầu này, độc lập với Tutor/Exam. Không lưu lựa chọn vào preset, không áp dụng cho ôn nhanh. Trước khi bắt đầu và trong phiên ghi rõ “Luyện nháp · Không lưu kết quả, không đổi lịch ôn. Thoát ứng dụng sẽ mất phiên.” Nhắc cả khả năng Android đóng tiến trình khi chạy nền. Không chuyển đổi qua lại khi phiên đã tạo, không cho nhập điểm nháp vào lịch sử.

### 4.2. Hợp đồng và vòng đời

Tách lệnh khởi tạo để bản cũ không thể bỏ qua một cờ lạ và tạo nhầm phiên thật. Phân biệt **lựa chọn tạm** của từng câu trong phiên chính thức (`study_update_item_draft`) với **phiên luyện nháp** độc lập.

| Lệnh IPC mới | Dữ liệu và kết quả |
| --- | --- |
| `practice_create_session({ input })` | Nhận `StudyCreateSessionInput`, áp dụng cùng kiểm tra, bộ lọc và cách chọn ca. Trả `{ kind: "practice", state: StudySessionStateDto }`. Rust sinh ID có tiền tố `practice:`. Nếu đã có phiên nháp, cho mở lại hoặc bỏ trước khi tạo mới |
| `practice_get_session()` | Trả phiên nháp hiện tại hoặc `null`. Xét hạn Exam trước khi trả, dùng để nối lại khi chuyển màn hình hoặc WebView tải lại |
| `practice_apply({ sessionId, action })` | `action` là union theo `type` trong bảng dưới. Rust kiểm tra ID, trạng thái, thời gian, quyền xem và thứ tự bước dưới cùng một khóa. Trả cùng cấu trúc với lệnh tạo hoặc `null` sau khi hủy |

| Hành động | Hành vi |
| --- | --- |
| `openItem(itemOrdinal)`, `updateDraft(itemOrdinal, selectedOptionOrdinal, isFlagged)` | Kiểm tra câu thuộc phiên, đáp án 1–4 hoặc `null` để xóa lựa chọn. Không sửa câu đã chốt, không mở nội dung bước bị khóa. Cờ nháp chỉ tồn tại trong phiên |
| Tutor · `submitTutor(itemOrdinal, selectedOptionOrdinal)` | Chấm một lần, mở lời giải câu vừa nộp và mở khóa bước tiếp theo. Hết câu thì kết thúc. Không cho nộp đáp án trống |
| Tutor · `pause`, `resume`, `finish` | Có thể tạm dừng và tiếp tục trong cùng tiến trình. Kết thúc sớm chỉ tính điểm trên các câu đã trả lời, chưa trả lời câu nào thì không hiện phần trăm. Câu chưa nộp không lộ lời giải |
| Exam · `lockStep(itemOrdinal, selectedOptionOrdinal)` | Chỉ áp dụng cho câu thuộc ca, yêu cầu có lựa chọn hợp lệ, khóa bước và cho sang bước tiếp. Không trả đáp án đúng, giải thích, điểm, gợi ý hay thông tin SRS trước khi nộp. Không cho tạm dừng |
| Exam · `observeClock`, `finish` | Chấm toàn bộ một lần khi nộp hoặc hết giờ. Tách số sai và bỏ trống, điểm bằng số đúng chia tổng số câu. Chỉ sau khi nộp mới mở lời giải và điểm |
| `abandon`, `dismiss` | Bỏ phiên đang làm trước hạn thì xóa nháp, không hiện lời giải mới. Sau nộp cho xem lại đến khi đóng kết quả bằng `dismiss`. Lệnh muộn không được tác động đến phiên mới |

- Giữ đồng hồ UTC với `deadlineEpochMs` của Rust. Bỏ qua dao động lùi bằng `max(now, lastObserved)`, báo lỗi nếu trước thời điểm bắt đầu. Kiểm tra khi mở lại, khi trở về từ nền và trước thao tác. Tại hoặc sau hạn, ưu tiên nộp do hết giờ kể cả khi vừa bấm bỏ. Xử lý nộp lặp và đồng hồ đồng thời bằng một lần chuyển trạng thái. Khi tiến trình đã chết, không có nháp để tự nộp lúc khởi động lại.
- Giữ Strict Exam Isolation ở Rust. [Tìm kiếm QBank](../../src-tauri/src/commands/slice1.rs) và [xem trước](../../src-tauri/src/commands/library.rs) phải kiểm tra cả Exam chính thức lẫn Exam nháp, kể cả tìm kiếm hỗn hợp. Xử lý hết hạn trước khi kiểm tra. Không cho mở phiên học khác để xem đáp án trong khi thi. Chặn tạo nháp khi đang thi chính thức và chặn bắt đầu thi chính thức khi nháp còn mở. Không dùng trạng thái giao diện làm rào chắn duy nhất.
- Mọi DTO nháp có `srs: null`. Ẩn bốn mức đánh giá và vô hiệu phím tắt đổi mức. Không tạo ID lượt ôn thật, không gọi `srs_override_review`. Giữ quy tắc Telex/VNI cho các phím khác. Nếu lệnh nháp lỗi hoặc thiếu, báo rõ và dừng, tuyệt đối không thử lại qua `study_create_session`.
- [Cram Mode Chặng 3](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md) có thể dùng chung cách chấm không ghi dữ liệu cho QBank. Chọn câu Weak-Spot, phân loại lỗi và luồng flashcard vẫn thuộc đặc tả Chặng 3.

## 5. Tương thích và đồng bộ

| Dữ liệu | Phiên học chính thức, kể cả nhóm mới | Phiên luyện nháp |
| --- | --- | --- |
| Phiên và lượt làm | Giữ `study_sessions`, `study_session_items`, `answer_attempts`. Tutor ghi khi nộp từng câu. Exam ghi khi nộp bài hoặc hết giờ | Không ghi vào ba bảng này. Cờ nháp không xuất hiện trong nhóm đã gắn cờ |
| Lịch ôn | Giữ tạo thẻ, chấm tự động và đổi mức theo hành vi hiện tại | Không tạo hoặc sửa `srs_cards`, `srs_review_logs`, trạng thái tạm dừng, ngày đến hạn, stability, difficulty hay số lần ôn |
| Thống kê | Giữ điểm, độ chính xác, mastery, ma trận, chuỗi học, heatmap và dự báo theo dữ liệu chính thức | Điểm chỉ hiện tại Bàn học. Không thêm vào lịch sử, thống kê, bộ lọc, hàng đợi, dự báo hoặc danh sách phiên chính thức |
| Đồng bộ và sao lưu | Giữ sự kiện `qbank/session_completed` cho phiên đã nộp hoặc bỏ và `srs/review_log` cho nhật ký ôn theo cơ chế hiện hành | Không có sự kiện trực tiếp hoặc qua backfill. Không vào ZIP, Drive hay bản khôi phục |

[Schema v1](../../crates/ash-core/src/db/schema_v1.rs) chỉ nhận mode `tutor` và `exam`. Giữ nguyên cấu trúc này. Với phiên chính thức, [outbox](../../crates/ash-core/src/db/sync_outbox.rs) chuyển `filter_snapshot_json` thành `filterSnapshot` dạng JSON và [merge](../../crates/ash-sync/src/merge.rs) lưu lại dưới dạng JSON. Máy nhận dùng item và revision đã ghim, không chạy lại bộ lọc. Kiểm tra bằng hai phiên bản trước khi coi `pool: "mastered"` tương thích. Không thêm trường bắt buộc vào sự kiện cũ.

Tùy chọn mục tiêu và mẫu chỉ nằm trên thiết bị. Lệnh đếm không sinh sự kiện. Các thao tác độc lập do người học chủ động thực hiện, như lưu highlight trên PDF, vẫn theo quy tắc riêng của Học liệu.

## 6. Kiểm thử cần đạt khi triển khai

Dùng kho QA tách biệt, thời điểm cố định và dữ liệu tổng hợp. Mở rộng [kiểm thử phiên](../../crates/ash-core/tests/qbank_session_tests.rs), [kiểm thử Tổng quan](../../crates/ash-core/tests/analytics_dashboard_tests.rs) và kiểm thử IPC. Bảng này là tiêu chí nghiệm thu, chưa phải báo cáo chạy tính năng.

**Dữ liệu để tái hiện ví dụ ở Mục 2.2.** Tạo 14 câu. Câu 1–10 có hai lượt đúng gần nhất trên revision hiện hành. Trong đó câu 1–7 thuộc M1, bài L1 hoặc L2, độ khó 3 hoặc 4. Câu 8 thuộc M2, câu 9 thuộc bài L3, câu 10 có độ khó 5. Câu 11 sai lượt cuối, câu 12 chỉ có một lượt đúng, câu 13 chỉ có lượt trên revision cũ, câu 14 đã ngừng hoạt động. Cho các lượt của từng câu trùng giờ và tăng dần ID theo thứ tự làm. Kỳ vọng 10 câu thành thạo toàn kho và đúng 7 câu khớp yêu cầu mẫu.

| Mã | Tình huống | Kết quả cần kiểm tra |
| --- | --- | --- |
| F1 | Không lượt, một đúng, sai rồi đúng, hai đúng, đúng rồi bỏ trống, đổi revision, trùng giờ, câu ngừng hoạt động | Kết quả theo Mục 2.1. Số `mastered` toàn kho bằng `mastery.mastered` trên cùng snapshot |
| F2 | Sáu nhóm × nhiều chuyên đề, bài và độ khó. ID trùng, lạ, rỗng, độ khó 0 và 6. Thẻ đến hạn đúng bằng thời điểm đếm | Không nhân đôi. Phân biệt lỗi đầu vào với giao rỗng. Với cùng dữ liệu, cùng giờ và không giới hạn, số đếm bằng số item tạo được hoặc 0 kèm lỗi không có câu khi tạo |
| F3 | Ba ví dụ Mục 2.3, ca chỉ khớp bước 1 và 3, bật/tắt trộn và giữ ca | Khi không trộn và giữ ca, ba kết quả lần lượt là 4, 3, 6. Khi trộn, mọi câu đều thỏa bộ lọc, thứ tự và khóa bước đúng với lựa chọn |
| F4 | Đổi lọc nhanh, lỗi đến muộn, nhập kho hoặc đồng bộ giữa đếm và tạo, mở mẫu cũ và mẫu có bài | Không dùng kết quả cũ, không tự nới phạm vi, không tạo phiên rỗng. Thử bản cũ đọc lại mẫu v1 |
| G1 | Chưa đặt, mục tiêu 20 với 19/20/23 mục gồm quá hạn, chỉ có thẻ, kho trống, ngày thứ 7 | Chỉ ngày có 23 mục báo vượt 3. Số quá hạn xuất hiện một lần trong tổng, hàng đợi hiện tại giữ nguyên |
| G2 | Mốc 00 giờ địa phương, đổi UTC+7 sang offset khác, app chạy nền, thẻ tạm dừng hoặc đã xóa | Dự báo và nhãn ngày lấy theo snapshot mới, không dồn sai ngày hoặc cộng thẻ đã loại |
| G3 | Lưu, tải lại, sửa, hủy, bỏ, nhập sai, khóa hỏng, chặn đọc hoặc ghi, hai thiết bị | Thông báo đúng trạng thái lưu, thiết bị thứ hai giữ tùy chọn riêng. Cảnh báo đọc được khi bỏ màu |
| P1 | Tutor nháp nộp đúng/sai, bấm hai lần, tạm dừng, mở lại, kết thúc sớm, bỏ sau khi đã chấm, đóng tiến trình | Chỉ mở lời giải đã nộp. Không tạo lịch sử. Sau khi tiến trình kết thúc không còn nháp |
| P2 | Exam nháp chốt ca, thử sửa bước, tìm kiếm và xem trước qua IPC, để trống, hết giờ khi ở nền, đồng hồ lùi, nộp và bỏ trùng hạn | Không rò đáp án trước khi nộp. Hết hạn thắng thao tác bỏ. Chỉ có một kết quả, điểm tính cả câu trống. Thử lại các lối tìm kiếm sau khi kết thúc |
| P3 | Thiếu IPC, gửi sai ID, lệnh đến sau khi đóng, đổi kho, tạo Exam thật trong khi nháp mở | Không rơi về phiên thật, không mở nhầm câu, không sửa phiên khác. Kiểm tra lại tự nộp Exam chính thức khi khởi động |
| S1 | So trước và sau P1–P3 với thẻ đã ôn và câu chưa có thẻ. Bật đồng bộ từ đầu rồi thử bật muộn, chạy backfill, xuất và nhập ZIP | Đối chiếu nội dung các bảng ở Mục 5, outbox, thống kê và lịch ôn trên hai máy. Không có chênh lệch do nháp, kể cả khi số bản ghi không đổi |
| S2 | Phiên thật từ `mastered` trên bản mới gửi tới bản cũ và ngược lại với nhóm cũ. Nhập lặp, thiếu revision rồi bổ sung kho | Mở đúng item, giữ snapshot và cơ chế hoãn hiện có, không nhân đôi lượt làm hoặc chấm FSRS lại |

Chạy `cargo test --workspace`, Clippy với `-D warnings`, `npx tsc --noEmit` và Vitest sau khi bỏ biến `CI`. Đo thời gian đếm khi thay bộ lọc liên tục trên kho 6.741 câu và lịch sử nhiều lượt. Thử ba chế độ bề mặt trên Windows Portable và Android giả lập API 35 ở 390/412 dp, vùng chạm ≥ 48 dp, tương phản chữ nhỏ ≥ 4,5:1 và phím tắt khi gõ Telex/VNI. Android thật vẫn thuộc cổng trước phát hành theo [HANDOFF](../HANDOFF.md).

## 7. Thứ tự thực hiện và hoàn tác

1. **Đã duyệt quy tắc và hợp đồng.** PO chốt cách đếm trước giới hạn, cách giữ bước đã lọc, mục tiêu theo thiết bị, thời gian giữ nháp và các lệnh ở Mục 2 và 4. Không cần migration cho phương án này.
2. **Triển khai từng phần độc lập.** Bắt đầu với mục tiêu dùng snapshot sẵn có, tiếp đến bộ lọc và phép đếm, cuối cùng là luyện nháp. Mỗi phần có commit và bằng chứng kiểm thử riêng. Chỉ bật luyện nháp khi đã kiểm tra cả cách ly Exam và đồng bộ.
3. **Nếu có hồi quy**, dừng tạo phiên nháp mới, cho đóng nháp còn mở và giữ các phiên chính thức. Có thể gỡ từng thay đổi giao diện và lệnh tương ứng, giữ nguyên khóa tùy chọn, mẫu, snapshot và lịch sử đã ghi. Không hạ schema, xóa DB hoặc phát sự kiện bù cho phiên nháp.
4. **Wave 4** vẫn theo [lộ trình hậu-v1](./2026-12-11-post-v1-roadmap-and-phase1-hardening-design.md). Cross-Book FTS5 là Chặng 2 kế tiếp, có đặc tả và nghiệm thu riêng. Tài liệu này không phê duyệt triển khai Wave 4.
