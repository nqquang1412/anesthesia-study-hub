---
name: ash-archify
description: Vẽ sơ đồ kiến trúc Mermaid ngoại tuyến gắn dẫn chứng file:line và lập bảng PR Delta Walkthrough cho các thay đổi chạm Rust crates, Tauri IPC, SQLite Schema v1 hoặc Cổng 2.
---

# Sơ đồ Kiến trúc & PR Delta Walkthrough (`ash-archify`)

Sử dụng kỹ năng này ở chế độ **chỉ đọc (`0` chi phí CI đám mây, `0` gửi mã nguồn ra dịch vụ ngoài)** khi chuẩn bị hoặc thanh tra các Pull Request chạm `crates/`, `src-tauri/`, cầu nối `152` lệnh Tauri IPC, `SQLite Schema v1`, hoặc bất kỳ ranh giới **Cổng 2** nào của `nqquang1412/anesthesia-study-hub`.

## 1. Dữ liệu Đầu vào Xác định (`0` Ảo giác)
1. **Làm mới & truy vấn đồ thị cục bộ (`Graphify` + Cầu nối IPC/SQLite):**
   - Khi mã nguồn thay đổi cấu trúc hàm/IPC/bảng, chạy `npm run graph:build` (trên PowerShell 5.1 kèm kiểm `$LASTEXITCODE`) để cập nhật `artifacts/graphify/graphify-out/graph.json`.
   - Truy vấn bán kính ảnh hưởng bằng công cụ MCP của `Graphify` (`get_node`, `get_neighbors`, `shortest_path`, `affected`, `import_cycles`) kết hợp `npm run architecture:report`.
2. **Mọi nút trong sơ đồ phải đối chiếu dòng thực tế:**
   - Đọc trực tiếp tệp nguồn để ghi chính xác `path/to/file:line` — tuyệt đối không đoán tên hàm, tên lệnh IPC hay tên bảng SQLite.

## 2. Chuẩn Sơ đồ Mermaid Tương thích GitHub
- Chỉ dùng các kiểu sơ đồ GitHub render ổn định: `flowchart TD`, `flowchart LR`, hoặc `sequenceDiagram`.
- **Bắt buộc đặt nhãn có ngoặc đơn, ngoặc vuông, dấu hai chấm hoặc mũi tên trong dấu ngoặc kép** (ví dụ: `UI["WorkbenchView (src/features/workbench/WorkbenchView.tsx:42)"]`), và **không** dùng thẻ HTML (`<br/>`, `<b>`) để tránh lỗi cú pháp parser.
- Thể hiện rõ đường đi xuyên các tầng bị tác động:
  `React 19 UI (src/) -> Tauri IPC (152 commands) -> Host Runtime (src-tauri/) -> Core Crates (ash-core / ash-storage / ash-sync / ash-android-bridge) -> SQLite Schema v1`.

## 3. Khung Bảng `PR Delta Walkthrough` Đính kèm PR / Biên bản Review

Khi đính kèm vào thân PR lớn hoặc Biên bản Đánh giá Độc lập (`ash-reviewer`), trình bày ngắn gọn bằng tiếng Việt (`PO-20`) gồm `3` mục:

1. **Sơ đồ Luồng Thay đổi (`Mermaid`):** Đánh dấu rõ nút giữ nguyên và nút thêm/sửa kèm `file:line`.
2. **Bảng Truy vết Thay đổi (`Delta Table`):**
   | Tầng kiến trúc | Điểm neo (`file:line`) | Hành vi Trước -> Sau | Bán kính ảnh hưởng ngoài diff (`Graphify affected`) |
   | :--- | :--- | :--- | :--- |
3. **Chốt Kiểm tra Bất biến & Cổng 2:**
   - Đối chiếu tác động lên `SQLite Schema v1` (`user_version = 1`), triggers bất biến `question_revisions` / `srs_review_logs`, ranh giới `<project-root>/data/` & `<filesDir>/ash_data/`, `152` lệnh IPC, `non-CDS` và `0` CDN.
   - Kết luận rõ: **`Không chạm Cổng 2`** hoặc **`Chạm Cổng 2 (Mục #...) — Cần Chủ dự án nqquang1412 chấp thuận`**.
