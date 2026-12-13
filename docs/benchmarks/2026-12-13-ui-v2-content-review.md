# UI v2 0.2.0 · Hồ sơ đối chiếu học liệu tích hợp

Ngày rà soát 13/12/2026. **0/7 mẫu được duyệt. Bản 0.2.0 để trống danh mục tích hợp.** Người học vẫn tạo được học liệu cá nhân. Duyệt [thiết kế Chặng 4](../specs/2026-12-13-wave-4-phase-4-osce-and-handbook-design.md) chỉ xác nhận cách hoạt động của phần mềm.

## Phạm vi 0.2.0 ngày 14/12/2026

Bảy đề mục dự kiến gồm bốn lưu đồ OSCE (LAST, tăng thân nhiệt ác tính MH, đường thở khó ngoài dự kiến ở người lớn, phản vệ chu phẫu), hai mục Sổ tay (IBW Devine, Apfel rút gọn) và một thẻ thuốc propofol. Chúng độc lập với sách, QBank và học liệu cá nhân của người học.

Đã kiểm tra `EMBEDDED` và `APPROVED_FILES` đều rỗng, chạy lại `cargo test -p ash-core --lib resources::pack` đạt 2/2. Hai bài này kiểm tra cơ chế đóng gói. Việc duyệt từng bản biên soạn cần thực hiện theo phiếu dưới đây khi có nội dung và hồ sơ quyền sử dụng.

## Kết quả đối chiếu nguồn

Đã đối chiếu thông tin thư mục và các trang hướng dẫn sử dụng tài liệu công khai bên dưới. Chưa có bản tiếng Việt, biên bản duyệt chuyên môn hoặc hồ sơ quyền sử dụng của từng bản biên soạn. Chưa có căn cứ để chép, dịch hoặc đưa hình, bảng và lưu đồ vào bộ cài.

| Mục | Tài liệu đã nhận diện | Việc cần hoàn tất trước khi duyệt |
| --- | --- | --- |
| LAST | [ASRA, bản ngày 01/11/2020 và mục Permissions for Reuse](https://asra.com/news-publications/asra-updates/blog-landing/guidelines/2020/11/01/checklist-for-treatment-of-local-anesthetic-systemic-toxicity) nêu các điều kiện khác nhau cho hình dùng trong đào tạo và cho ấn phẩm thương mại. Trang đang báo rà soát bản mới. | Kiểm tra lại phiên bản khi biên soạn. Chốt phạm vi dùng hình, dịch và phân phối. Lưu bằng chứng áp dụng cho bản cụ thể. Soạn riêng câu hỏi nhớ lại. |
| MH | [MHAUS, Managing a Crisis](https://www.mhaus.org/healthcare-professionals/managing-a-crisis/). [Điều khoản của MHAUS](https://www.mhaus.org/about/legal/) yêu cầu chấp thuận bằng văn bản khi sao chép, phân phối lại hoặc sửa đổi tài liệu, kể cả cho mục đích giáo dục. | Ghi phiên bản nguồn và phạm vi trạm. Chưa có văn bản cho phép. |
| Đường thở khó | [DAS 2025, PMID 41203471](https://pubmed.ncbi.nlm.nih.gov/41203471/), BJA 2026, 136(1), trang 283–307, DOI `10.1016/j.bja.2025.10.006`. | Chốt đối tượng người lớn và bối cảnh ngoài dự kiến. Đối chiếu từng nhánh với toàn văn và xác minh quyền dùng hình, văn bản. |
| Phản vệ chu phẫu | [Thuật toán RCUK, PDF một trang](https://www.resus.org.uk/sites/default/files/2024-01/2526%20AAP%20RCUK%20periop%20anaphylaxis-8C.pdf), [hướng dẫn và biểu mẫu xin phép](https://www.resus.org.uk/application-permission-reproduce-rcuk-materials). | Xác nhận ngày hiệu lực, nguồn từng nhánh và phạm vi phân phối trong ứng dụng. Không mặc định ngoại lệ dạy học nội bộ áp dụng cho bộ cài. |
| IBW Devine | [Bài tổng quan và bảng so sánh](https://pmc.ncbi.nlm.nih.gov/articles/PMC8646317/) cùng [bài về nguồn gốc phương trình](https://journals.sagepub.com/doi/10.1345/aph.19381). | Bổ sung ấn bản, chương và trang hoặc bảng của giáo trình. Duyệt cách quy đổi hệ mét, miền giá trị, bộ thử và quyền dùng. |
| Apfel rút gọn | [Bài gốc, PMID 10485781](https://pubmed.ncbi.nlm.nih.gov/10485781/), DOI `10.1097/00000542-199909000-00022`. | Bổ sung vị trí trong giáo trình, phạm vi và quyền dùng. Duyệt các trường hợp thử độc lập cho bài tập cộng điểm. |
| Thẻ thuốc propofol dự kiến | [DailyMed, PROPOFOL injection, emulsion](https://www.dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=548d5192-2e5e-4c1b-8f17-940b6e791ae5), đơn vị đóng gói Meitheal Pharmaceuticals Inc., trang cập nhật 12/12/2025. | Xác nhận chế phẩm, thị trường, phiên bản nhãn, giáo trình và vị trí tra cứu. Duyệt nguồn từng trường, đơn vị, dữ liệu thử và quyền dùng. |

## Phiếu duyệt cho một revision

Mỗi mục có một phiếu riêng. Người phụ trách lưu hồ sơ gốc ngoài bộ cài. Trong metadata chỉ ghi tham chiếu có thể kiểm tra, tránh thông tin riêng tư.

- [ ] Ghi `itemId`, `revisionId`, `packVersion`, phạm vi sử dụng, danh sách nguồn và ngày đối chiếu `checked` theo `YYYY-MM-DD`.
- [ ] Ghi bằng chứng quyền sử dụng `rightsEvidence` cùng tình trạng `rights` của từng nguồn. Xác nhận phạm vi dịch, chỉnh sửa, hình ảnh và phân phối ngoại tuyến.
- [ ] Người phụ trách chuyên môn duyệt bản tiếng Việt và bộ thử cụ thể, ghi `reviewer`, `reviewedOn` và SHA-256 của `payload` đã chuẩn hóa. Ngày duyệt phải từ ngày đối chiếu nguồn cuối cùng trở đi.
- [ ] Lưu SHA-256 toàn tệp UTF-8 đã duyệt, kể cả metadata. Đưa đúng tệp và mã băm từ biên bản vào `EMBEDDED` và `APPROVED_FILES` trong [pack.rs](../../crates/ash-core/src/resources/pack.rs). Khi thay đổi tệp, đối chiếu và duyệt lại.
- [ ] Chạy `cargo test -p ash-core --lib resources::pack` và cổng phát hành. Đối chiếu lại nguồn trên UI và bảo đảm mục cá nhân hoặc nhận qua Drive không có nhãn tích hợp.

Kiểm tra bằng mã chỉ đối chiếu dữ liệu với hồ sơ đã chốt. Người phụ trách chuyên môn và người xác nhận quyền sử dụng chịu trách nhiệm về nội dung của hồ sơ.
