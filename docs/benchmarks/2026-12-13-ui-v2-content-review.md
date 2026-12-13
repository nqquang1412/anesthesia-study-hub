# UI v2 0.2.0 · Hồ sơ học liệu R1

Ngày 14/12/2026, PO đồng ý nội dung R1 và yêu cầu dựng lại 0.2.0 với đủ bảy mục. PO bỏ yêu cầu tên người duyệt chuyên môn và bằng chứng quyền sử dụng. Giữ nguồn, ngày đối chiếu và trạng thái nguồn đã ghi trong từng bản R1. Quyết định này không xác nhận quyền của bên thứ ba hay bổ sung ý kiến thẩm định độc lập.

[Đọc nội dung R1](../review/2026-12-14-hoc-lieu-r1.md) hoặc [mở phiếu ngoại tuyến](../review/2026-12-14-hoc-lieu-r1.html). Phiếu dùng để ghi nhận xét và xuất JSON, không tự thay đổi gói tích hợp. Đã bỏ ô nhập tên, tham chiếu quyền sử dụng và cảnh báo thiếu tên. Kết luận cùng nhận xét cũ trong trình duyệt vẫn được đọc. Những trường cũ này không được xuất lại. Kiểm thử DOM mô phỏng đã kiểm tra điều hướng, lưu, mở lại, in và xuất JSON, chưa kiểm tra bố cục trực quan trong trình duyệt.

## Bảy phiên bản đã đối chiếu

Các mã dưới đây được đối chiếu với nội dung tại `fd18b47` và quyết định đã ghi tại `a2959b9`. Mã ứng dụng `9b84ea3` giữ nguyên toàn bộ `payload`, `itemId`, `revisionId`, ngôn ngữ và SHA-256 của từng mục. Cả bảy tệp dùng `packVersion=R1`, `reviewedOn=2026-12-14`. Đã loại ghi chú biên soạn khỏi bộ cài. Tệp Sổ tay kèm tham chiếu giáo trình ngoài payload.

| Mục | Revision R1 | SHA-256 nội dung |
| --- | --- | --- |
| LAST | `67af04ad-d562-5600-88c6-99544e7ce7dd` | `17fce0bbd63cd5468d070385cfb6fc90e1b159930d48e94171b3edcb51c4e351` |
| MH | `b140830c-07fc-5e9c-b5d4-f6d37818b03c` | `e62069d557c1a53e55ac7998aaec8f790ac65b541745057fe2bd338452679e2c` |
| DAS | `0a5e662c-0f58-532a-acd3-ba4388673c88` | `bae8b0eff29fe9c8d06a831681ab2cb000897abe6f6c2cb26bfedf3ac900bc49` |
| RCUK | `0eba8f01-0f80-576b-8931-1601bf37485e` | `4c6a7a62952007a22a80d65b4b1d38582c185b9a763da57b3766ebcc42f1413d` |
| IBW | `420efc42-ead7-587b-a1af-04601afc630b` | `73d163ec693b40e35ff00f8e6fcbad9615a8436d6d2a9cb4fb1f88169125282c` |
| APFEL | `ee25f503-74d2-5a20-b14f-3706e3e41a54` | `f2780510200067d2211e908436abb7896f1bbbbd4b7f658277aa342bcc5ff122` |
| PRO | `ab07715c-8584-5fd4-b42b-c63d9308ddc4` | `551e69c6dda23870099e3e64fc20d745a37fbadd4b879c58da49d0764c881131` |

## Kiểm tra đóng gói

- Bốn đồ thị OSCE gồm 23 bước. Ba mục Sổ tay có 6 ví dụ Devine, 16 tổ hợp Apfel và 4 ví dụ quy đổi trên nhãn propofol. Mỗi mục vẫn có phạm vi và nguồn. Dữ liệu cá nhân và Drive không được cấp nhãn mẫu tích hợp.
- Riêng Devine, metadata của bản tích hợp khai báo hai lựa chọn 45,5 và 50 kg. UI không chọn sẵn. Rust kiểm tra giá trị bằng số hữu tỉ, chấp nhận dấu phẩy hoặc dấu chấm và từ chối giá trị trung gian, kể cả khi phía gọi tự gửi lựa chọn khác. Ràng buộc này nằm trong tệp được kiểm tra mã băm toàn phần.
- Mở lại kho không tạo trùng, không tự đưa mẫu vào lịch ôn hoặc hàng đợi đồng bộ. Kiểm tra ngày vẫn từ chối ngày không hợp lệ hoặc trước ngày đối chiếu nguồn. Chỉ tệp đã có mã băm trong [pack.rs](../../crates/ash-core/src/resources/pack.rs) được cài. SHA-256 toàn tệp UTF-8, LF được ghi riêng bên dưới.

| Tệp tích hợp | SHA-256 toàn tệp |
| --- | --- |
| [apfel.json](../../crates/ash-core/src/resources/r1/apfel.json) | `8fa5280e61474933997bac3961559437f9092a0369bf15daa03818850e8d3f42` |
| [das.json](../../crates/ash-core/src/resources/r1/das.json) | `0ba638f8d7915de72631457cb51f08f0de65da4ca1ac330455d7614412687155` |
| [ibw.json](../../crates/ash-core/src/resources/r1/ibw.json) | `7ce718abf71582d0e438830317df3d3498351021b5235dde06e8b360e7b51f08` |
| [last.json](../../crates/ash-core/src/resources/r1/last.json) | `95713def4c5e4fcd9be804537e81815e7f5e8576b64988e85e83f06ccda9be1c` |
| [mh.json](../../crates/ash-core/src/resources/r1/mh.json) | `64dffe6692d7910cc576d3c36a9a8f3b66a86c883c8c39707caf4b82b201b92c` |
| [pro.json](../../crates/ash-core/src/resources/r1/pro.json) | `bd266d4325901822a1fe6ea94c99161301faa4608202a931fcb3610cf3fbb46e` |
| [rcuk.json](../../crates/ash-core/src/resources/r1/rcuk.json) | `eb0d1eae571f37dbe065eaf6038530b6cb4b485dcc01b32778965497d221686c` |

## Đối chiếu nguồn trước khi đóng gói

Dưới đây là ghi chú biên soạn ban đầu. Tình trạng từng nguồn chỉ mang tính thông tin. Bộ cài không kèm bản sao sách, hình hoặc trang tài liệu gốc.

| Mục | Tài liệu đã nhận diện | Ghi chú đối chiếu ban đầu |
| --- | --- | --- |
| LAST | [ASRA, bản ngày 01/11/2020 và mục Permissions for Reuse](https://asra.com/news-publications/asra-updates/blog-landing/guidelines/2020/11/01/checklist-for-treatment-of-local-anesthetic-systemic-toxicity) nêu các điều kiện khác nhau cho hình dùng trong đào tạo và cho ấn phẩm thương mại. Trang đang báo rà soát bản mới. | Kiểm tra lại phiên bản khi biên soạn. Chốt phạm vi dùng hình, dịch và phân phối. Lưu bằng chứng áp dụng cho bản cụ thể. Đối chiếu câu hỏi tự biên soạn ở R1. |
| MH | [MHAUS, Managing a Crisis](https://www.mhaus.org/healthcare-professionals/managing-a-crisis/). [Điều khoản của MHAUS](https://www.mhaus.org/about/legal/) yêu cầu chấp thuận bằng văn bản khi sao chép, phân phối lại hoặc sửa đổi tài liệu, kể cả cho mục đích giáo dục. | Kiểm tra phạm vi trạm R1 và phiên bản nguồn tại thời điểm duyệt. Chưa có văn bản cho phép. |
| Đường thở khó | [DAS 2025, PMID 41203471](https://pubmed.ncbi.nlm.nih.gov/41203471/), BJA 2026, 136(1), trang 283–307, DOI `10.1016/j.bja.2025.10.006`. | Chốt đối tượng người lớn và bối cảnh ngoài dự kiến. Đối chiếu từng nhánh với toàn văn và xác minh quyền dùng hình, văn bản. |
| Phản vệ chu phẫu | [Thuật toán RCUK, PDF một trang](https://www.resus.org.uk/sites/default/files/2024-01/2526%20AAP%20RCUK%20periop%20anaphylaxis-8C.pdf), [hướng dẫn và biểu mẫu xin phép](https://www.resus.org.uk/application-permission-reproduce-rcuk-materials). | Xác nhận ngày hiệu lực, nguồn từng nhánh và phạm vi phân phối trong ứng dụng. Không mặc định ngoại lệ dạy học nội bộ áp dụng cho bộ cài. |
| IBW Devine | [Bài tổng quan và bảng so sánh](https://pmc.ncbi.nlm.nih.gov/articles/PMC8646317/) cùng [bài về nguồn gốc phương trình](https://journals.sagepub.com/doi/10.1345/aph.19381). | Miller’s Anesthesia 10, Chương 28, tr. 814 đề cập phương trình. [Peterson và cộng sự, Bảng 3](https://pmc.ncbi.nlm.nih.gov/articles/PMC4841935/) cung cấp hệ số. Duyệt quy đổi, miền bài tập, ví dụ và quyền dùng. |
| Apfel rút gọn | [Bài gốc, PMID 10485781](https://pubmed.ncbi.nlm.nih.gov/10485781/), DOI `10.1097/00000542-199909000-00022`. | Morgan & Mikhail 7, Chương 17, Hình 17–2. Đối chiếu tiêu chí với bài gốc. Duyệt 16 tổ hợp, trường bỏ trống và quyền dùng. |
| Thẻ thuốc propofol dự kiến | [DailyMed, PROPOFOL injection, emulsion](https://www.dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=548d5192-2e5e-4c1b-8f17-940b6e791ae5), đơn vị đóng gói Meitheal Pharmaceuticals Inc., trang cập nhật 12/12/2025. | Morgan & Mikhail 7, Chương 9, PDF 240. Xác nhận phạm vi nhãn Mỹ sửa 07/2024, các trường thông tin, đơn vị và quyền dùng. |

## Khi thay đổi học liệu

1. Khi thay nội dung, tạo revision mới, ghi rõ nguồn và ngày đối chiếu, kiểm tra lại bản tiếng Việt và bộ ví dụ. Giữ lịch sử các revision đã dùng.
2. Kiểm tra SHA-256 của payload chuẩn hóa và SHA-256 toàn tệp. Đối chiếu ngày, nguồn theo từng trường và vị trí giáo trình cho Sổ tay. Tên và tệp bằng chứng quyền sử dụng không bắt buộc. Không tự điền giá trị thay thế.
3. Chạy `cargo test -p ash-core --lib resources::pack`, `cargo test -p ash-core --test resources_tests` và cổng hai nền tảng. Khi thay bộ tích hợp phải dựng, ký và kiểm tra lại tệp phân phối.
