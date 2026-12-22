---
trigger: model_decision
description: Apply when editing React 19 UI components, Tailwind CSS v4 tokens, clinical study screens, PDF reader, keyboard shortcuts, or frontend Vitest tests in anesthesia-study-hub-rs.
---

# Quy chuẩn Giao diện Y khoa, Tiếng Việt & Frontend (`anesthesia-study-hub-rs`)

1. **Ngôn ngữ (`PO-20`) & Y khoa (`non-CDS`):** Giao diện và tài liệu dùng tiếng Việt; giữ nguyên thuật ngữ y khoa và định danh kỹ thuật tiếng Anh (`FSRS-5`, `SAF`, `PDFium`, `OAuth`, `non-CDS`). Tuyệt đối giữ tính `non-CDS` (không tư vấn chẩn đoán/điều trị tự động); chỉ hiển thị dữ liệu thật có nguồn (*Truth-telling UI*, không thêm `Peer Accuracy`, `Peer Avg` hay dữ liệu giả).
2. **Hệ thống màu & ngoại tuyến 100% (UI v2):**
   - Khung Obsidian Slate (`--bg-sidebar` `#111317`, `--bg-page` `#161A20`, `--bg-card-telemetry` `#1D222B`) + giấy Warm Archival Ivory (`--surface-paper-bg` `#FBF9F5`, `--surface-paper-recessed` `#F3EFE6`, `--surface-paper-fg` `#1F1B16`).
   - Màu nhấn xanh mực (`--accent` / `--btn-primary-bg`: sáng `#1F4AA8` chữ `#FFFFFF`, hover `#173A87`, nền mềm `--accent-soft` `#E6EDFA` chữ `--accent-on-soft` `#173A87`; tối `#A5C1FF` chữ `#0F1B36`, hover `#C1D4FF`, nền mềm `#1F3052` chữ `#C1D4FF`; vòng tiêu điểm `--focus-ring` sáng `#C2571A` / tối `#FFC48A`), nhãn đến hạn `--due` (nâu đồng sáng `#8A4A10` / tối `#F0B56C`), viền ô nhập `--border-input` (`>= 3,0:1`); màu Monitor đồ họa giữ sắc gốc nền tối (`#4CA87A`, `#E09F3E`, `#4AA3DF`, `#D9534F`) và chuyển sắc đậm `>= 3,0:1` trên nền sáng (`#287951`, `#A8610D`, `#2078AD`, `#D9534F`), cấm dùng `--coral`/`--monitor-*` làm màu chữ nhỏ.
   - Chỉ dùng font đóng gói cục bộ (`Inter`, `JetBrains Mono`, `Literata` cho `--font-serif` kèm văn bản OFL trong `public/licenses/` → `dist/licenses/`), `tabular-nums` cho số liệu/liều lượng/đồng hồ, **0 CDN ngoài** trong `dist/`.
3. **Chế độ bề mặt & Theme:** Giữ `ash-color-scheme`, `data-theme`, meta `color-scheme`, `set_system_bar_theme(theme)` và selector `:where(:root:has(> head > meta[name="color-scheme"][content="dark"]))` (không dùng `:root[data-theme=...]`).
4. **Mobile & Bộ gõ tiếng Việt (`Telex`/`VNI`):** Vùng chạm tối thiểu `48 × 48 dp` trên mobile; mọi phím tắt phải bỏ qua khi `event.isComposing || event.keyCode === 229` hoặc đang focus ô nhập liệu/`contenteditable`.
5. **Kiểm thử & Build Frontend (Windows PowerShell 5.1):**
   - Chạy `npx tsc --noEmit`, `npm test -- --run` (qua [`scripts/run-vitest.mjs`](../../scripts/run-vitest.mjs) chuẩn hóa chữ hoa/thường `cwd` trên Windows, **giữ nguyên biến `CI`**), sau đó `npm run build` và `. .\scripts\assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir .\dist`.
   - Nếu buộc phải chạy trực tiếp `npx vitest` ngoài launcher, cần chạy từ `cwd` có chữ ổ đĩa in hoa chuẩn (`D:\...`).
