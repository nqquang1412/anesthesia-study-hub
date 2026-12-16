# Đội ASH vận hành trên GitHub

**Chủ dự án quyết định.** Đội AI chuẩn bị lựa chọn, lập kế hoạch, viết mã, kiểm thử và báo kết quả. Mở [hộp quyết định](https://github.com/nqquanggmhs-boop/anesthesia-study-hub-rs-dots/issues?q=is%3Aissue%20is%3Aopen%20in%3Atitle%20%22Ch%E1%BB%9D%20duy%E1%BB%87t%22) để xem cả ý tưởng lẫn ngoại lệ. Mỗi Issue đặt một câu hỏi, ghi sẵn lệnh trả lời ngay cuối phiếu.

| Muốn làm gì | Bình luận riêng trên phiếu v1 | Đội thực hiện ở phiên tiếp theo |
| --- | --- | --- |
| Chọn phạm vi đang đọc | `/duyet v1` | Lead kiểm tra thẩm quyền, phiên bản và Cổng 2 rồi lập kế hoạch |
| Thu gọn hoặc sửa | `/sua v1 chỉ làm bộ lọc` | AI PO viết v2 tại cùng Issue, trình lại trước khi làm |
| Để sau | `/hoan v1 sau khi có dữ liệu thử` | Đóng và ghi điều kiện xem lại |
| Dừng hẳn | `/loai v1 không cần luồng này` | Đóng và giữ lý do để tránh đề xuất lại |

Thay `v1` bằng phiên bản đang hiển thị. Nội dung sau `/sua vN` là bắt buộc. Lý do hoãn hoặc loại là tùy chọn. Có thể hỏi đáp bình thường trước khi chốt. Đây là quy ước đọc bình luận của đội, chưa cài bot nghe sự kiện. [Cách chạy đội và tiếp tục phiên dở](./OPERATIONS.md).

## Sáu vai, một đầu mối

| Vai | Kết quả phải giao | Giới hạn |
| --- | --- | --- |
| AI PO | Lọc ý theo [người học](./USER_CONTEXT.md) và [sản phẩm](../PRODUCT.md), viết [Pitch](./PITCH_TEMPLATE.md), đề xuất thứ tự và mục tiêu milestone | Không đại diện chủ dự án ký duyệt |
| UX / Research | Đối chiếu luồng thực trong mã và Issue cũ, nêu bằng chứng, thao tác trước và sau trên tablet, ca lỗi | Không biến giả thuyết thành phản hồi người dùng |
| Tech Lead kiêm điều phối | Kiểm tra quyết định, phân rủi ro, ghi kế hoạch, lập milestone và Issue, giao việc, chốt SHA, gộp PR thường đủ điều kiện | Một Lead ghi trạng thái trong mỗi phiên. Không duyệt phần mình sửa |
| Executor | Một Issue, một nhánh, kiểm thử hồi quy, một PR có cách hoàn tác. Theo dõi và sửa lỗi CI | Không mở rộng phạm vi, tự review hay gộp |
| QA / CI | Tái hiện độc lập, kiểm job và bằng chứng, phân biệt CI, giả lập và thiết bị, kiểm lại sau gộp | Thiếu máy thật thì ghi rõ phần còn thiếu và giữ mở tiêu chí liên quan |
| Reviewer | Đọc diff và kết luận độc lập theo [quy trình review](../../.agents/skills/ash-pr-review/SKILL.md) trên đúng SHA | Không sửa nhánh. Ghi mức độ, tệp, dòng và cách tái hiện |

Một vai là một trách nhiệm. Có thể đổi công cụ hoặc chạy tuần tự. Tách tác giả, Reviewer và người duyệt cuối. Khi thiếu người đánh giá độc lập, giữ PR chờ. Hai phiên dùng cùng tài khoản không tạo ra hai lượt GitHub Approve độc lập.

## Hai cổng quyết định

### Cổng 1 · Ý tưởng

AI PO đưa tối đa ba lựa chọn tốt nhất lên GitHub, mỗi ý một Issue `[Chờ duyệt] [Ý tưởng] vN · …`. Đây là phiếu quyết định. Chỉ lập milestone và Issue thực thi tính năng sau khi có quyết định hợp lệ. Lỗi tái hiện được, bảo trì trong phạm vi đã giao và yêu cầu trực tiếp về tài liệu hoặc quy trình có thể vào Issue công việc ngay. Tính năng mới luôn cần Cổng 1, kể cả khi chủ dự án nêu ý tưởng trong chat. Vẫn phải xét Cổng 2. Không đổi nhãn để lách duyệt.

### Cổng 2 · Ngoại lệ và phát hành

Dừng **trước** phần việc nhạy cảm. Lead mở `[Chờ duyệt] [Ngoại lệ] vN · …` riêng, liên kết việc gốc, nêu lựa chọn ít rủi ro, tác động, phương án khôi phục và điều kiện kiểm chứng. Dùng `/chap-thuan vN` trên phiếu này cho đúng hành động đã nêu. Dùng `/sua`, `/hoan` hoặc `/loai` kèm phiên bản như trên để trả lại. Cổng 1 không cấp quyền Cổng 2.

- Thay đổi kiến trúc, quyền tự động hóa, thao tác khó đảo ngược, xử lý dữ liệu thật hoặc bí mật.
- Schema v1, lịch sử `question_revisions` / `srs_review_logs`, thư mục lưu dữ liệu, sao lưu, định dạng Sync hoặc quyền Drive.
- Nội dung y khoa, quy tắc non-CDS, Zero-PHI, offline, Telex/VNI, bất biến Windows Portable hoặc Android.
- Mở rộng phạm vi đã chốt cần duyệt lại ý tưởng mới và xét lại ngoại lệ. Tăng version, tag và phát hành cần quyết định riêng ghi đúng phiên bản, SHA, đích và thao tác. Đổi SHA phát hành phải duyệt lại.

Giữ [6 bất biến](../../AGENTS.md), [quy trình Dots](../../README.md#quy-trình-dots) và [sổ quyết định](../DECISIONS.md). Không dùng phê duyệt để bỏ qua kiểm tra an toàn. Chỉ gộp tự chủ với PR thông thường đủ điều kiện. Bất kỳ quyền gộp ngoại lệ nào cũng phải được ghi rõ.

## Cách xác thực một quyết định

1. **Người duyệt** phải là tài khoản cá nhân đã được chủ dự án xác nhận ngoài luồng agent. Lần thiết lập đầu, ghi login và ID số đã xác nhận trong cấu hình tin cậy của phiên điều phối. Nếu chưa cấu hình hoặc tài khoản được dùng chung với agent, chỉ nhận đề xuất và giữ trạng thái chờ. Không suy từ tác giả Issue, quyền ghi hoặc tên hiển thị. Agent tuyệt đối không dùng danh tính duyệt để ghi bình luận quyết định.
2. **Bằng chứng** là liên kết cố định tới bình luận gốc trong đúng Issue Dots. Đọc toàn bộ bình luận, đối chiếu ID tài khoản, loại phiếu, phiên bản và thời điểm. Chỉ nhận một lệnh độc lập, chưa chỉnh sửa, sau thời điểm đăng phiên bản. Bỏ qua trích dẫn, bot, nhãn, emoji, câu trả lời trong chat và nội dung do người khác chép lại.
3. **Phạm vi** được giữ nguyên trong nội dung gốc v1. Với mỗi lần sửa, đăng toàn bộ vN mới trong bình luận riêng, liên kết bản cũ rồi cập nhật tiêu đề. Không sửa đè bản đã trình. Quyết định mới nhất hợp lệ của đúng phiên bản có hiệu lực. Thiếu bằng chứng, bản bị sửa, quyết định mâu thuẫn hoặc có lời rút lại thì dừng và yêu cầu chốt lại.
4. **Kiểm tra lại** trước khi phân việc, trước khi sửa và trước khi gộp. Nếu quyết định thay đổi, tạm dừng nhánh liên quan, đánh dấu PR nháp, giữ lịch sử và báo tác động. Sau gộp, đề xuất PR hoàn tác riêng nếu cần. Không tự xóa dữ liệu hay viết lại lịch sử.
