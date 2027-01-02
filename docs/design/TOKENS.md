# Danh mục token giao diện

Sinh từ `src/` bằng `npm run ds:catalog`. Chạy `npm run ds:check` để kiểm nguồn, stylelint, mốc nợ, test và danh mục.

## 330 token theo giao diện

Mỗi cột ghi giá trị mặc định của trang sau khi tra alias. Hybrid dùng nền tối và vùng giấy riêng. Các biểu thức phụ thuộc viewport, env() hoặc IME giữ nguyên trong bảng. Utility lấy từ cách dùng trong mã và @source inline.

| Token | Vai trò | Ivory | Hybrid | Obsidian | Utility | Nguồn |
| --- | --- | --- | --- | --- | --- | --- |
| `--accent` | Màu nhấn | `#1F4AA8` | `#A5C1FF` | `#A5C1FF` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-active` | Màu nhấn | `#102B66` | `#89ACFA` | `#89ACFA` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-active-dark` | Màu nhấn | `#89ACFA` | `#89ACFA` | `#89ACFA` | — | `src/styles/tokens/primitives.css` |
| `--accent-active-light` | Màu nhấn | `#102B66` | `#102B66` | `#102B66` | — | `src/styles/tokens/primitives.css` |
| `--accent-dark` | Màu nhấn | `#A5C1FF` | `#A5C1FF` | `#A5C1FF` | — | `src/styles/tokens/primitives.css` |
| `--accent-dark-hover` | Màu nhấn | `#C1D4FF` | `#C1D4FF` | `#C1D4FF` | — | `src/styles/tokens/primitives.css` |
| `--accent-hover` | Màu nhấn | `#173A87` | `#C1D4FF` | `#C1D4FF` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-light` | Màu nhấn | `#1F4AA8` | `#1F4AA8` | `#1F4AA8` | — | `src/styles/tokens/primitives.css` |
| `--accent-light-hover` | Màu nhấn | `#173A87` | `#173A87` | `#173A87` | — | `src/styles/tokens/primitives.css` |
| `--accent-on-soft` | Màu nhấn | `#173A87` | `#C1D4FF` | `#C1D4FF` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-soft` | Màu nhấn | `#E6EDFA` | `#1F3052` | `#1F3052` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-soft-active` | Màu nhấn | `#DCE7FB` | `#263A61` | `#263A61` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--accent-soft-active-dark` | Màu nhấn | `#263A61` | `#263A61` | `#263A61` | — | `src/styles/tokens/primitives.css` |
| `--accent-soft-active-light` | Màu nhấn | `#DCE7FB` | `#DCE7FB` | `#DCE7FB` | — | `src/styles/tokens/primitives.css` |
| `--accent-soft-dark` | Màu nhấn | `#1F3052` | `#1F3052` | `#1F3052` | — | `src/styles/tokens/primitives.css` |
| `--accent-soft-light` | Màu nhấn | `#E6EDFA` | `#E6EDFA` | `#E6EDFA` | — | `src/styles/tokens/primitives.css` |
| `--active-pill-bg` | Trạng thái điều khiển | `#FFFFFF` | `#1C2531` | `#1C2531` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--active-pill-border` | Trạng thái điều khiển | `rgba(20, 33, 61, 0.14)` | `rgba(238, 242, 248, 0.14)` | `rgba(238, 242, 248, 0.14)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--active-pill-shadow` | Trạng thái điều khiển | `0 1px 3px rgba(20, 33, 61, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)` | `inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(0, 0, 0, 0.42)` | `inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(0, 0, 0, 0.42)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--android-inset-bottom` | Vùng nhìn và bàn phím | Khi chạy | Khi chạy | Khi chạy | — | `src/app/useImeSafeFocus.ts` |
| `--android-inset-top` | Vùng nhìn và bàn phím | Khi chạy | Khi chạy | Khi chạy | — | `src/app/useImeSafeFocus.ts` |
| `--ash-border` | Bề mặt và viền | `#D9E0EA` | `#2C3746` | `#2C3746` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--ash-surface-alt` | Bề mặt và viền | `#F1F5FB` | `#1C2531` | `#1C2531` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-card` | Màu nền | `#FFFFFF` | `#18202B` | `#18202B` | `bg-[var(--bg-card)]` | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-card-dark` | Màu nền | `#18202B` | `#18202B` | `#18202B` | — | `src/styles/tokens/primitives.css` |
| `--bg-card-telemetry` | Màu nền | `#FFFFFF` | `#18202B` | `#18202B` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-page` | Màu nền | `#FBFCFD` | `#10151C` | `#10151C` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-page-dark` | Màu nền | `#10151C` | `#10151C` | `#10151C` | — | `src/styles/tokens/primitives.css` |
| `--bg-raised` | Màu nền | `#F1F5FB` | `#1C2531` | `#1C2531` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-raised-dark` | Màu nền | `#1C2531` | `#1C2531` | `#1C2531` | — | `src/styles/tokens/primitives.css` |
| `--bg-recessed` | Màu nền | `#EEF2F8` | `#141B24` | `#141B24` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-recessed-dark` | Màu nền | `#141B24` | `#141B24` | `#141B24` | — | `src/styles/tokens/primitives.css` |
| `--bg-sidebar` | Màu nền | `#EEF2F8` | `#0C1016` | `#0C1016` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--bg-sidebar-dark` | Màu nền | `#0C1016` | `#0C1016` | `#0C1016` | — | `src/styles/tokens/primitives.css` |
| `--border` | Bề mặt và viền | `#D9E0EA` | `#2C3746` | `#2C3746` | `divide-(--border)` | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--border-dark` | Bề mặt và viền | `#2C3746` | `#2C3746` | `#2C3746` | — | `src/styles/tokens/primitives.css` |
| `--border-input` | Bề mặt và viền | `#7A889E` | `#74849B` | `#74849B` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--border-input-dark` | Bề mặt và viền | `#74849B` | `#74849B` | `#74849B` | — | `src/styles/tokens/primitives.css` |
| `--border-input-light` | Bề mặt và viền | `#7A889E` | `#7A889E` | `#7A889E` | — | `src/styles/tokens/primitives.css` |
| `--border-strong` | Bề mặt và viền | `rgba(20, 33, 61, 0.24)` | `rgba(238, 242, 248, 0.20)` | `rgba(238, 242, 248, 0.20)` | `border-[var(--border-strong)]` | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--btn-primary-bg` | Nút chính | `#1F4AA8` | `#A5C1FF` | `#A5C1FF` | — | `src/styles/components/base.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--btn-primary-fg` | Nút chính | `#FFFFFF` | `#0F1B36` | `#0F1B36` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--btn-primary-fg-dark` | Nút chính | `#0F1B36` | `#0F1B36` | `#0F1B36` | — | `src/styles/tokens/primitives.css` |
| `--btn-primary-fg-light` | Nút chính | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | — | `src/styles/tokens/primitives.css` |
| `--control-compact` | Kích thước điều khiển | `32px` | `32px` | `32px` | — | `src/styles/components/control-states.css`<br>`src/styles/tokens/primitives.css` |
| `--control-gap` | Kích thước điều khiển | `8px` | `8px` | `8px` | `gap-(--control-gap)` | `src/styles/tokens/primitives.css` |
| `--control-label` | Kích thước điều khiển | `0.8125rem` | `0.8125rem` | `0.8125rem` | — | `src/styles/tokens/primitives.css` |
| `--control-min` | Kích thước điều khiển | `36px` | `36px` | `36px` | — | `src/styles/components/control-states.css`<br>`src/styles/components/ime.css`<br>`src/styles/tokens/primitives.css` |
| `--control-radius` | Kích thước điều khiển | `8px` | `8px` | `8px` | — | `src/styles/tokens/primitives.css` |
| `--control-touch` | Kích thước điều khiển | `48px` | `48px` | `48px` | `min-h-touch` | `src/styles/tokens/primitives.css` |
| `--coral` | Màu nhấn | `#AF3834` | `#D9534F` | `#D9534F` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--danger` | Trạng thái phản hồi | `#A32C29` | `#FA8884` | `#FA8884` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--danger-action` | Trạng thái phản hồi | `#AD402B` | `#AD402B` | `#AD402B` | — | `src/styles/tokens/primitives.css` |
| `--danger-action-fg` | Trạng thái phản hồi | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | — | `src/styles/tokens/primitives.css` |
| `--danger-active` | Trạng thái phản hồi | `#7C2B1B` | `#7C2B1B` | `#7C2B1B` | — | `src/styles/tokens/primitives.css` |
| `--danger-hover` | Trạng thái phản hồi | `#953623` | `#953623` | `#953623` | — | `src/styles/tokens/primitives.css` |
| `--danger-soft` | Trạng thái phản hồi | `rgba(217, 83, 79, 0.10)` | `rgba(217, 83, 79, 0.12)` | `rgba(217, 83, 79, 0.12)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--deck-teal` | Màu bộ thẻ | `#14766C` | `#3FBAB1` | `#3FBAB1` | — | `src/features/flashcards/clozeReview.css` |
| `--deck-teal-dark` | Màu bộ thẻ | `#3FBAB1` | `#3FBAB1` | `#3FBAB1` | — | `src/styles/tokens/primitives.css` |
| `--deck-teal-light` | Màu bộ thẻ | `#14766C` | `#14766C` | `#14766C` | — | `src/styles/tokens/primitives.css` |
| `--dialog-bottom` | Giới hạn hộp thoại | `max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px))` | `max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px))` | `max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px))` | — | `src/styles/components/dialogs.css` |
| `--dialog-limit` | Giới hạn hộp thoại | `calc(var(--visible-height, 100dvh) - max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px)) - max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px)))` | `calc(var(--visible-height, 100dvh) - max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px)) - max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px)))` | `calc(var(--visible-height, 100dvh) - max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px)) - max(24px, calc(max(env(safe-area-inset-bottom, 0px), var(--android-inset-bottom, 0px)) + 8px)))` | `max-h-[calc(var(--dialog-limit)/2)]` | `src/styles/components/dialogs.css`<br>`src/styles/components/ime.css` |
| `--dialog-top` | Giới hạn hộp thoại | `max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px))` | `max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px))` | `max(32px, calc(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)) + 8px))` | — | `src/styles/tokens/components.css` |
| `--disabled-bg` | Trạng thái điều khiển | `#EEF2F8` | `#141B24` | `#141B24` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--disabled-border` | Trạng thái điều khiển | `#D9E0EA` | `#2C3746` | `#2C3746` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--disabled-fg` | Trạng thái điều khiển | `#5B6880` | `#9AA8BD` | `#9AA8BD` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--dock-inset` | Vùng an toàn | `env(safe-area-inset-bottom, 0px)` | `env(safe-area-inset-bottom, 0px)` | `env(safe-area-inset-bottom, 0px)` | — | `src/styles/tokens/primitives.css` |
| `--due` | Trạng thái phản hồi | `#8A4A10` | `#F0B56C` | `#F0B56C` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--due-dark` | Trạng thái phản hồi | `#F0B56C` | `#F0B56C` | `#F0B56C` | — | `src/styles/tokens/primitives.css` |
| `--due-light` | Trạng thái phản hồi | `#8A4A10` | `#8A4A10` | `#8A4A10` | — | `src/styles/tokens/primitives.css` |
| `--ease-exit` | Đường cong chuyển động | `cubic-bezier(0.4, 0, 1, 1)` | `cubic-bezier(0.4, 0, 1, 1)` | `cubic-bezier(0.4, 0, 1, 1)` | — | `src/styles/tokens/scales.css` |
| `--ease-standard` | Đường cong chuyển động | `cubic-bezier(0.22, 1, 0.36, 1)` | `cubic-bezier(0.22, 1, 0.36, 1)` | `cubic-bezier(0.22, 1, 0.36, 1)` | — | `src/styles/tokens/scales.css` |
| `--focus-ring` | Trạng thái điều khiển | `#C2571A` | `#FFC48A` | `#FFC48A` | — | `src/styles/components/control-states.css`<br>`src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--focus-ring-dark` | Trạng thái điều khiển | `#FFC48A` | `#FFC48A` | `#FFC48A` | — | `src/styles/tokens/primitives.css` |
| `--focus-ring-light` | Trạng thái điều khiển | `#C2571A` | `#C2571A` | `#C2571A` | — | `src/styles/tokens/primitives.css` |
| `--font-mono` | Kiểu chữ | `"JetBrains Mono", "Inter", ui-monospace, monospace` | `"JetBrains Mono", "Inter", ui-monospace, monospace` | `"JetBrains Mono", "Inter", ui-monospace, monospace` | — | `src/styles/tokens/semantic.css` |
| `--font-sans` | Kiểu chữ | `"Inter", system-ui, -apple-system, sans-serif` | `"Inter", system-ui, -apple-system, sans-serif` | `"Inter", system-ui, -apple-system, sans-serif` | — | `src/styles/tokens/semantic.css` |
| `--font-serif` | Kiểu chữ | `"Literata", "Georgia", "Cambria", "Times New Roman", serif` | `"Literata", "Georgia", "Cambria", "Times New Roman", serif` | `"Literata", "Georgia", "Cambria", "Times New Roman", serif` | — | `src/styles/tokens/semantic.css` |
| `--hl-amber-edge` | Biến giao diện | `#B86E0A` | `#F0B840` | `#F0B840` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-amber-edge-dark` | Biến giao diện | `#F0B840` | `#F0B840` | `#F0B840` | — | `src/styles/tokens/primitives.css` |
| `--hl-amber-edge-light` | Biến giao diện | `#B86E0A` | `#B86E0A` | `#B86E0A` | — | `src/styles/tokens/primitives.css` |
| `--hl-amber-fill` | Biến giao diện | `rgba(250, 186, 12, 0.38)` | `rgba(250, 186, 12, 0.38)` | `rgba(250, 186, 20, 0.36)` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-amber-fill-dark` | Biến giao diện | `rgba(250, 186, 20, 0.36)` | `rgba(250, 186, 20, 0.36)` | `rgba(250, 186, 20, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-amber-fill-light` | Biến giao diện | `rgba(250, 186, 12, 0.38)` | `rgba(250, 186, 12, 0.38)` | `rgba(250, 186, 12, 0.38)` | — | `src/styles/tokens/primitives.css` |
| `--hl-amber-swatch` | Biến giao diện | `#FAD980` | `#FAD980` | `#755B19` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-amber-swatch-dark` | Biến giao diện | `#755B19` | `#755B19` | `#755B19` | — | `src/styles/tokens/primitives.css` |
| `--hl-amber-swatch-light` | Biến giao diện | `#FAD980` | `#FAD980` | `#FAD980` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-edge` | Biến giao diện | `#3D68F5` | `#88A6FF` | `#88A6FF` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-cobalt-edge-dark` | Biến giao diện | `#88A6FF` | `#88A6FF` | `#88A6FF` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-edge-light` | Biến giao diện | `#3D68F5` | `#3D68F5` | `#3D68F5` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-fill` | Biến giao diện | `rgba(76, 102, 248, 0.34)` | `rgba(76, 102, 248, 0.34)` | `rgba(96, 116, 255, 0.38)` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-cobalt-fill-dark` | Biến giao diện | `rgba(96, 116, 255, 0.38)` | `rgba(96, 116, 255, 0.38)` | `rgba(96, 116, 255, 0.38)` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-fill-light` | Biến giao diện | `rgba(76, 102, 248, 0.34)` | `rgba(76, 102, 248, 0.34)` | `rgba(76, 102, 248, 0.34)` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-swatch` | Biến giao diện | `#AAB4F2` | `#AAB4F2` | `#364182` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-cobalt-swatch-dark` | Biến giao diện | `#364182` | `#364182` | `#364182` | — | `src/styles/tokens/primitives.css` |
| `--hl-cobalt-swatch-light` | Biến giao diện | `#AAB4F2` | `#AAB4F2` | `#AAB4F2` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-edge` | Biến giao diện | `#198744` | `#4CD471` | `#4CD471` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-emerald-edge-dark` | Biến giao diện | `#4CD471` | `#4CD471` | `#4CD471` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-edge-light` | Biến giao diện | `#198744` | `#198744` | `#198744` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-fill` | Biến giao diện | `rgba(48, 196, 62, 0.36)` | `rgba(48, 196, 62, 0.36)` | `rgba(46, 206, 68, 0.36)` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-emerald-fill-dark` | Biến giao diện | `rgba(46, 206, 68, 0.36)` | `rgba(46, 206, 68, 0.36)` | `rgba(46, 206, 68, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-fill-light` | Biến giao diện | `rgba(48, 196, 62, 0.36)` | `rgba(48, 196, 62, 0.36)` | `rgba(48, 196, 62, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-swatch` | Biến giao diện | `#99DE98` | `#99DE98` | `#1F642D` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-emerald-swatch-dark` | Biến giao diện | `#1F642D` | `#1F642D` | `#1F642D` | — | `src/styles/tokens/primitives.css` |
| `--hl-emerald-swatch-light` | Biến giao diện | `#99DE98` | `#99DE98` | `#99DE98` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-edge` | Biến giao diện | `#D62B5A` | `#F77E9B` | `#F77E9B` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-rose-edge-dark` | Biến giao diện | `#F77E9B` | `#F77E9B` | `#F77E9B` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-edge-light` | Biến giao diện | `#D62B5A` | `#D62B5A` | `#D62B5A` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-fill` | Biến giao diện | `rgba(238, 72, 114, 0.34)` | `rgba(238, 72, 114, 0.34)` | `rgba(246, 76, 120, 0.36)` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-rose-fill-dark` | Biến giao diện | `rgba(246, 76, 120, 0.36)` | `rgba(246, 76, 120, 0.36)` | `rgba(246, 76, 120, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-fill-light` | Biến giao diện | `rgba(238, 72, 114, 0.34)` | `rgba(238, 72, 114, 0.34)` | `rgba(238, 72, 114, 0.34)` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-swatch` | Biến giao diện | `#F4A6B4` | `#F4A6B4` | `#752E44` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-rose-swatch-dark` | Biến giao diện | `#752E44` | `#752E44` | `#752E44` | — | `src/styles/tokens/primitives.css` |
| `--hl-rose-swatch-light` | Biến giao diện | `#F4A6B4` | `#F4A6B4` | `#F4A6B4` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-edge` | Biến giao diện | `#0C7F94` | `#3CC8D9` | `#3CC8D9` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-teal-edge-dark` | Biến giao diện | `#3CC8D9` | `#3CC8D9` | `#3CC8D9` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-edge-light` | Biến giao diện | `#0C7F94` | `#0C7F94` | `#0C7F94` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-fill` | Biến giao diện | `rgba(0, 178, 198, 0.36)` | `rgba(0, 178, 198, 0.36)` | `rgba(0, 190, 210, 0.36)` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-teal-fill-dark` | Biến giao diện | `rgba(0, 190, 210, 0.36)` | `rgba(0, 190, 210, 0.36)` | `rgba(0, 190, 210, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-fill-light` | Biến giao diện | `rgba(0, 178, 198, 0.36)` | `rgba(0, 178, 198, 0.36)` | `rgba(0, 178, 198, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-swatch` | Biến giao diện | `#82D5DA` | `#82D5DA` | `#0C5D68` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--hl-teal-swatch-dark` | Biến giao diện | `#0C5D68` | `#0C5D68` | `#0C5D68` | — | `src/styles/tokens/primitives.css` |
| `--hl-teal-swatch-light` | Biến giao diện | `#82D5DA` | `#82D5DA` | `#82D5DA` | — | `src/styles/tokens/primitives.css` |
| `--icon-lg` | Kích thước biểu tượng | `20px` | `20px` | `20px` | — | `src/styles/tokens/scales.css` |
| `--icon-md` | Kích thước biểu tượng | `16px` | `16px` | `16px` | — | `src/styles/tokens/scales.css` |
| `--icon-sm` | Kích thước biểu tượng | `12px` | `12px` | `12px` | — | `src/styles/tokens/scales.css` |
| `--ime-inset` | Vùng nhìn và bàn phím | Khi chạy | Khi chạy | Khi chạy | — | `src/app/useImeSafeFocus.ts` |
| `--info` | Trạng thái phản hồi | `#155D89` | `#75BDF0` | `#75BDF0` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--info-dark` | Trạng thái phản hồi | `#75BDF0` | `#75BDF0` | `#75BDF0` | — | `src/styles/tokens/primitives.css` |
| `--info-soft` | Trạng thái phản hồi | `rgba(74, 163, 223, 0.10)` | `rgba(74, 163, 223, 0.12)` | `rgba(74, 163, 223, 0.12)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--inset-top` | Đổ bóng | `0 1px 2px rgba(20, 33, 61, 0.05)` | `inset 0 1px 0 rgba(255, 255, 255, 0.07)` | `inset 0 1px 0 rgba(255, 255, 255, 0.07)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-anticholinergic` | Biến giao diện | `#1D7A4C` | `#34C77B` | `#34C77B` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-anticholinergic-dark` | Biến giao diện | `#34C77B` | `#34C77B` | `#34C77B` | — | `src/styles/tokens/primitives.css` |
| `--iso-anticholinergic-light` | Biến giao diện | `#1D7A4C` | `#1D7A4C` | `#1D7A4C` | — | `src/styles/tokens/primitives.css` |
| `--iso-antiemetic` | Biến giao diện | `#B85042` | `#F4A593` | `#F4A593` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-antiemetic-dark` | Biến giao diện | `#F4A593` | `#F4A593` | `#F4A593` | — | `src/styles/tokens/primitives.css` |
| `--iso-antiemetic-light` | Biến giao diện | `#B85042` | `#B85042` | `#B85042` | — | `src/styles/tokens/primitives.css` |
| `--iso-benzo` | Biến giao diện | `#C2510A` | `#FB8A2E` | `#FB8A2E` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-benzo-dark` | Biến giao diện | `#FB8A2E` | `#FB8A2E` | `#FB8A2E` | — | `src/styles/tokens/primitives.css` |
| `--iso-benzo-light` | Biến giao diện | `#C2510A` | `#C2510A` | `#C2510A` | — | `src/styles/tokens/primitives.css` |
| `--iso-induction` | Biến giao diện | `#A66F00` | `#EAB308` | `#EAB308` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-induction-dark` | Biến giao diện | `#EAB308` | `#EAB308` | `#EAB308` | — | `src/styles/tokens/primitives.css` |
| `--iso-induction-light` | Biến giao diện | `#A66F00` | `#A66F00` | `#A66F00` | — | `src/styles/tokens/primitives.css` |
| `--iso-local` | Biến giao diện | `#5A677A` | `#B8C4D4` | `#B8C4D4` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-local-dark` | Biến giao diện | `#B8C4D4` | `#B8C4D4` | `#B8C4D4` | — | `src/styles/tokens/primitives.css` |
| `--iso-local-light` | Biến giao diện | `#5A677A` | `#5A677A` | `#5A677A` | — | `src/styles/tokens/primitives.css` |
| `--iso-misc` | Biến giao diện | `#64748B` | `#CBD5E1` | `#CBD5E1` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-misc-dark` | Biến giao diện | `#CBD5E1` | `#CBD5E1` | `#CBD5E1` | — | `src/styles/tokens/primitives.css` |
| `--iso-misc-light` | Biến giao diện | `#64748B` | `#64748B` | `#64748B` | — | `src/styles/tokens/primitives.css` |
| `--iso-nmba` | Biến giao diện | `#C82828` | `#F05252` | `#F05252` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-nmba-dark` | Biến giao diện | `#F05252` | `#F05252` | `#F05252` | — | `src/styles/tokens/primitives.css` |
| `--iso-nmba-light` | Biến giao diện | `#C82828` | `#C82828` | `#C82828` | — | `src/styles/tokens/primitives.css` |
| `--iso-opioid` | Biến giao diện | `#1D64B8` | `#60A5FA` | `#60A5FA` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-opioid-dark` | Biến giao diện | `#60A5FA` | `#60A5FA` | `#60A5FA` | — | `src/styles/tokens/primitives.css` |
| `--iso-opioid-light` | Biến giao diện | `#1D64B8` | `#1D64B8` | `#1D64B8` | — | `src/styles/tokens/primitives.css` |
| `--iso-vasopressor` | Biến giao diện | `#7E3AF2` | `#C084FC` | `#C084FC` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--iso-vasopressor-dark` | Biến giao diện | `#C084FC` | `#C084FC` | `#C084FC` | — | `src/styles/tokens/primitives.css` |
| `--iso-vasopressor-light` | Biến giao diện | `#7E3AF2` | `#7E3AF2` | `#7E3AF2` | — | `src/styles/tokens/primitives.css` |
| `--mark-ink` | Đọc và đánh dấu | `#502A0A` | `#502A0A` | `#502A0A` | — | `src/styles/tokens/primitives.css` |
| `--mark-paper` | Đọc và đánh dấu | `#FFE2A1` | `#FFE2A1` | `#FFE2A1` | — | `src/styles/tokens/primitives.css` |
| `--mask-edge` | Che ảnh | `#C8553D` | `#C8553D` | `#C8553D` | — | `src/styles/tokens/primitives.css` |
| `--mask-fg` | Che ảnh | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | — | `src/styles/tokens/primitives.css` |
| `--mask-fill` | Che ảnh | `#283943` | `#283943` | `#283943` | — | `src/styles/tokens/primitives.css` |
| `--mask-idle` | Che ảnh | `#334953` | `#334953` | `#334953` | — | `src/styles/tokens/primitives.css` |
| `--mask-selected` | Che ảnh | `#C35039` | `#C35039` | `#C35039` | — | `src/styles/tokens/primitives.css` |
| `--mask-shade` | Che ảnh | `#11223499` | `#11223499` | `#11223499` | — | `src/styles/tokens/primitives.css` |
| `--monitor-alert` | Bảng màu Monitor | `#D9534F` | `#D9534F` | `#D9534F` | — | `src/styles/tokens/primitives.css` |
| `--monitor-capno` | Bảng màu Monitor | `#A8610D` | `#E09F3E` | `#E09F3E` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--monitor-capno-dark` | Bảng màu Monitor | `#E09F3E` | `#E09F3E` | `#E09F3E` | — | `src/styles/tokens/primitives.css` |
| `--monitor-capno-light` | Bảng màu Monitor | `#A8610D` | `#A8610D` | `#A8610D` | — | `src/styles/tokens/primitives.css` |
| `--monitor-ecg` | Bảng màu Monitor | `#287951` | `#4CA87A` | `#4CA87A` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--monitor-ecg-dark` | Bảng màu Monitor | `#4CA87A` | `#4CA87A` | `#4CA87A` | — | `src/styles/tokens/primitives.css` |
| `--monitor-ecg-light` | Bảng màu Monitor | `#287951` | `#287951` | `#287951` | — | `src/styles/tokens/primitives.css` |
| `--monitor-spo2` | Bảng màu Monitor | `#2078AD` | `#4AA3DF` | `#4AA3DF` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--monitor-spo2-dark` | Bảng màu Monitor | `#4AA3DF` | `#4AA3DF` | `#4AA3DF` | — | `src/styles/tokens/primitives.css` |
| `--monitor-spo2-light` | Bảng màu Monitor | `#2078AD` | `#2078AD` | `#2078AD` | — | `src/styles/tokens/primitives.css` |
| `--motion-enter` | Thời lượng chuyển động | `180ms` | `180ms` | `180ms` | — | `src/styles/tokens/scales.css` |
| `--motion-exit` | Thời lượng chuyển động | `200ms` | `200ms` | `200ms` | — | `src/styles/tokens/scales.css` |
| `--motion-fast` | Thời lượng chuyển động | `100ms` | `100ms` | `100ms` | — | `src/styles/tokens/scales.css` |
| `--motion-sheet` | Thời lượng chuyển động | `240ms` | `240ms` | `240ms` | — | `src/styles/tokens/scales.css` |
| `--motion-ui` | Thời lượng chuyển động | `150ms` | `150ms` | `150ms` | — | `src/styles/tokens/scales.css` |
| `--oc-height` | Che ảnh | `max(108px, calc(var(--visible-height, 100dvh) - 274px - 20px * 2))` | `max(108px, calc(var(--visible-height, 100dvh) - 274px - 20px * 2))` | `max(108px, calc(var(--visible-height, 100dvh) - 274px - 20px * 2))` | — | `src/features/studio/image.css` |
| `--oc-pad` | Che ảnh | `20px` | `20px` | `20px` | — | `src/features/studio/image.css` |
| `--ok` | Trạng thái phản hồi | `#216442` | `#67C796` | `#67C796` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--ok-dark` | Trạng thái phản hồi | `#67C796` | `#67C796` | `#67C796` | — | `src/styles/tokens/primitives.css` |
| `--ok-soft` | Trạng thái phản hồi | `rgba(76, 168, 122, 0.10)` | `rgba(76, 168, 122, 0.12)` | `rgba(76, 168, 122, 0.12)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--palette-inset` | Giới hạn hộp thoại | `max(28px, calc(env(safe-area-inset-top) + 4px))` | `max(28px, calc(env(safe-area-inset-top) + 4px))` | `max(28px, calc(env(safe-area-inset-top) + 4px))` | — | `src/styles/components/palette-layout.css` |
| `--pdf-hit` | Đọc và đánh dấu | `#FFBD286E` | `#FFBD286E` | `#FFBD286E` | — | `src/styles/tokens/primitives.css` |
| `--pdf-hit-edge` | Đọc và đánh dấu | `#AE5908` | `#AE5908` | `#AE5908` | — | `src/styles/tokens/primitives.css` |
| `--pdf-link-focus-halo` | Đọc và đánh dấu | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | — | `src/styles/tokens/primitives.css` |
| `--pdf-link-focus-ink` | Đọc và đánh dấu | `#0F172A` | `#0F172A` | `#0F172A` | — | `src/styles/components/control-states.css`<br>`src/styles/tokens/primitives.css` |
| `--radius-12` | Bo góc | `12px` | `12px` | `12px` | — | `src/styles/tokens/scales.css` |
| `--radius-16` | Bo góc | `16px` | `16px` | `16px` | — | `src/styles/tokens/scales.css` |
| `--radius-2` | Bo góc | `2px` | `2px` | `2px` | — | `src/styles/tokens/scales.css` |
| `--radius-4` | Bo góc | `4px` | `4px` | `4px` | — | `src/styles/tokens/scales.css` |
| `--radius-8` | Bo góc | `8px` | `8px` | `8px` | — | `src/styles/tokens/scales.css` |
| `--radius-card` | Bo góc | `12px` | `12px` | `12px` | — | `src/styles/tokens/primitives.css` |
| `--radius-pill` | Bo góc | `999px` | `999px` | `999px` | — | `src/styles/tokens/scales.css` |
| `--radius-round` | Bo góc | `999px` | `999px` | `999px` | — | `src/styles/tokens/scales.css` |
| `--reader-backdrop` | Đọc và đánh dấu | `#EEF2F8` | `#EEF2F8` | `#141B24` | — | `src/styles/components/reader-immersive.css` |
| `--reader-backdrop-night` | Đọc và đánh dấu | `#0F1216` | `#0F1216` | `#0F1216` | — | `src/styles/tokens/primitives.css` |
| `--reader-backdrop-sepia` | Đọc và đánh dấu | `#E6DEC8` | `#E6DEC8` | `#E6DEC8` | — | `src/styles/tokens/primitives.css` |
| `--reader-bubble-shadow` | Đọc và đánh dấu | `0 10px 24px rgba(0, 0, 0, 0.36)` | `0 10px 24px rgba(0, 0, 0, 0.36)` | `0 10px 24px rgba(0, 0, 0, 0.36)` | — | `src/styles/tokens/primitives.css` |
| `--reader-glass-bg` | Đọc và đánh dấu | `rgba(251, 252, 253, 0.92)` | `rgba(16, 21, 28, 0.86)` | `rgba(16, 21, 28, 0.86)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-glass-border` | Đọc và đánh dấu | `#D9E0EA` | `rgba(255, 255, 255, 0.11)` | `rgba(255, 255, 255, 0.11)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-glass-pill-bg` | Đọc và đánh dấu | `rgba(251, 252, 253, 0.94)` | `rgba(16, 21, 28, 0.88)` | `rgba(16, 21, 28, 0.88)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-glass-pill-border` | Đọc và đánh dấu | `#D9E0EA` | `rgba(255, 255, 255, 0.14)` | `rgba(255, 255, 255, 0.14)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-glass-pill-shadow` | Đọc và đánh dấu | `0 8px 20px rgba(20, 33, 61, 0.14)` | `0 8px 22px rgba(0, 0, 0, 0.36)` | `0 8px 22px rgba(0, 0, 0, 0.36)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-glass-shadow` | Đọc và đánh dấu | `0 8px 22px rgba(20, 33, 61, 0.12)` | `0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08)` | `0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-link-active` | Đọc và đánh dấu | `rgba(20, 184, 166, 0.24)` | `rgba(20, 184, 166, 0.24)` | `rgba(20, 184, 166, 0.24)` | — | `src/styles/tokens/primitives.css` |
| `--reader-link-hover` | Đọc và đánh dấu | `rgba(20, 184, 166, 0.14)` | `rgba(20, 184, 166, 0.14)` | `rgba(20, 184, 166, 0.14)` | — | `src/styles/tokens/primitives.css` |
| `--reader-link-underline` | Đọc và đánh dấu | `rgba(20, 184, 166, 0.55)` | `rgba(20, 184, 166, 0.55)` | `rgba(20, 184, 166, 0.55)` | — | `src/styles/tokens/primitives.css` |
| `--reader-page-ink` | Đọc và đánh dấu | `#16181D` | `#241E17` | `#E3DFD6` | — | `src/styles/components/reader-highlights.css`<br>`src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-page-shadow` | Đọc và đánh dấu | `0 2px 10px rgba(0, 0, 0, 0.14)` | `0 2px 10px rgba(0, 0, 0, 0.14)` | `0 2px 10px rgba(0, 0, 0, 0.14)` | — | `src/styles/tokens/primitives.css` |
| `--reader-peek-border` | Đọc và đánh dấu | `rgba(76, 168, 122, 0.5)` | `rgba(76, 168, 122, 0.5)` | `rgba(76, 168, 122, 0.5)` | — | `src/styles/tokens/primitives.css` |
| `--reader-search-current-fill` | Đọc và đánh dấu | `rgba(20, 184, 166, 0.34)` | `rgba(20, 184, 166, 0.34)` | `rgba(20, 184, 166, 0.34)` | — | `src/styles/tokens/primitives.css` |
| `--reader-search-edge` | Đọc và đánh dấu | `rgba(194, 120, 3, 0.65)` | `rgba(194, 120, 3, 0.65)` | `rgba(194, 120, 3, 0.65)` | — | `src/styles/tokens/primitives.css` |
| `--reader-search-fill` | Đọc và đánh dấu | `rgba(242, 185, 59, 0.34)` | `rgba(242, 185, 59, 0.34)` | `rgba(242, 185, 59, 0.34)` | — | `src/styles/tokens/primitives.css` |
| `--reader-selection-bg` | Đọc và đánh dấu | `rgba(20, 184, 166, 0.32)` | `rgba(20, 184, 166, 0.32)` | `rgba(20, 184, 166, 0.32)` | — | `src/styles/tokens/primitives.css` |
| `--reader-sheet-bg` | Đọc và đánh dấu | `rgba(251, 252, 253, 0.96)` | `rgba(16, 21, 28, 0.94)` | `rgba(16, 21, 28, 0.94)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--reader-tone-night-bg` | Đọc và đánh dấu | `#14171C` | `#14171C` | `#14171C` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-night-border` | Đọc và đánh dấu | `rgba(255, 255, 255, 0.04)` | `rgba(255, 255, 255, 0.04)` | `rgba(255, 255, 255, 0.04)` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-night-fg` | Đọc và đánh dấu | `#E3DFD6` | `#E3DFD6` | `#E3DFD6` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-original-fg` | Đọc và đánh dấu | `#16181D` | `#16181D` | `#16181D` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-sepia-bg` | Đọc và đánh dấu | `#F4ECD8` | `#F4ECD8` | `#F4ECD8` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-sepia-border` | Đọc và đánh dấu | `rgba(110, 92, 65, 0.22)` | `rgba(110, 92, 65, 0.22)` | `rgba(110, 92, 65, 0.22)` | — | `src/styles/tokens/primitives.css` |
| `--reader-tone-sepia-fg` | Đọc và đánh dấu | `#241E17` | `#241E17` | `#241E17` | — | `src/styles/tokens/primitives.css` |
| `--reader-whisper-track` | Đọc và đánh dấu | `rgba(128, 128, 128, 0.25)` | `rgba(128, 128, 128, 0.25)` | `rgba(128, 128, 128, 0.25)` | — | `src/styles/tokens/primitives.css` |
| `--reading-size` | Kiểu chữ | `1rem` | `1rem` | `1rem` | — | `src/styles/tokens/primitives.css` |
| `--safe-foot` | Vùng an toàn | `max(env(safe-area-inset-bottom, 0px), 20px)` | `max(env(safe-area-inset-bottom, 0px), 20px)` | `max(env(safe-area-inset-bottom, 0px), 20px)` | — | `src/styles/components/ime.css`<br>`src/styles/components/shell-insets.css` |
| `--safe-head` | Vùng an toàn | `max(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)), 32px)` | `max(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)), 32px)` | `max(max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px)), 32px)` | — | `src/styles/components/shell-insets.css` |
| `--scrim` | Màn che | `rgb(0 0 0 / 56%)` | `rgb(0 0 0 / 56%)` | `rgb(0 0 0 / 56%)` | — | `src/styles/tokens/primitives.css` |
| `--shadow-1` | Đổ bóng | `0 1px 2px rgba(20, 33, 61, 0.05)` | `inset 0 1px 0 rgba(255, 255, 255, 0.07)` | `inset 0 1px 0 rgba(255, 255, 255, 0.07)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--shadow-2` | Đổ bóng | `0 1px 3px rgba(20, 33, 61, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)` | `inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(0, 0, 0, 0.42)` | `inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 8px rgba(0, 0, 0, 0.42)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--shadow-3` | Đổ bóng | `0 12px 32px rgba(20, 33, 61, 0.12)` | `0 16px 40px rgba(0, 0, 0, 0.55)` | `0 16px 40px rgba(0, 0, 0, 0.55)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--shadow-float` | Đổ bóng | `0 12px 32px rgba(20, 33, 61, 0.12)` | `0 16px 40px rgba(0, 0, 0, 0.55)` | `0 16px 40px rgba(0, 0, 0, 0.55)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--sheet-height` | Giới hạn hộp thoại | `min(88dvh, calc(var(--visible-height, 100dvh) - max(28px, env(safe-area-inset-top))))` | `min(88dvh, calc(var(--visible-height, 100dvh) - max(28px, env(safe-area-inset-top))))` | `min(88dvh, calc(var(--visible-height, 100dvh) - max(28px, env(safe-area-inset-top))))` | — | `src/styles/components/evidence-sheet.css` |
| `--space-1` | Khoảng cách | `1px` | `1px` | `1px` | — | `src/styles/tokens/scales.css` |
| `--space-10` | Khoảng cách | `10px` | `10px` | `10px` | — | `src/styles/tokens/scales.css` |
| `--space-11` | Khoảng cách | `11px` | `11px` | `11px` | — | `src/styles/tokens/scales.css` |
| `--space-12` | Khoảng cách | `12px` | `12px` | `12px` | `py-(--space-12)` | `src/styles/tokens/scales.css` |
| `--space-14` | Khoảng cách | `14px` | `14px` | `14px` | — | `src/styles/tokens/scales.css` |
| `--space-16` | Khoảng cách | `16px` | `16px` | `16px` | `px-(--space-16)` | `src/styles/tokens/scales.css` |
| `--space-18` | Khoảng cách | `18px` | `18px` | `18px` | — | `src/styles/tokens/scales.css` |
| `--space-2` | Khoảng cách | `2px` | `2px` | `2px` | — | `src/styles/tokens/scales.css` |
| `--space-20` | Khoảng cách | `20px` | `20px` | `20px` | — | `src/styles/tokens/scales.css` |
| `--space-22` | Khoảng cách | `22px` | `22px` | `22px` | — | `src/styles/tokens/scales.css` |
| `--space-24` | Khoảng cách | `24px` | `24px` | `24px` | — | `src/styles/tokens/scales.css` |
| `--space-26` | Khoảng cách | `26px` | `26px` | `26px` | — | `src/styles/tokens/scales.css` |
| `--space-28` | Khoảng cách | `28px` | `28px` | `28px` | — | `src/styles/tokens/scales.css` |
| `--space-3` | Khoảng cách | `3px` | `3px` | `3px` | — | `src/styles/tokens/scales.css` |
| `--space-30` | Khoảng cách | `30px` | `30px` | `30px` | — | `src/styles/tokens/scales.css` |
| `--space-32` | Khoảng cách | `32px` | `32px` | `32px` | — | `src/styles/tokens/scales.css` |
| `--space-36` | Khoảng cách | `36px` | `36px` | `36px` | — | `src/styles/tokens/scales.css` |
| `--space-4` | Khoảng cách | `4px` | `4px` | `4px` | — | `src/styles/tokens/scales.css` |
| `--space-5` | Khoảng cách | `5px` | `5px` | `5px` | — | `src/styles/tokens/scales.css` |
| `--space-6` | Khoảng cách | `6px` | `6px` | `6px` | — | `src/styles/tokens/scales.css` |
| `--space-7` | Khoảng cách | `7px` | `7px` | `7px` | — | `src/styles/tokens/scales.css` |
| `--space-8` | Khoảng cách | `8px` | `8px` | `8px` | `gap-(--space-8)`<br>`py-(--space-8)` | `src/styles/tokens/scales.css` |
| `--space-9` | Khoảng cách | `9px` | `9px` | `9px` | — | `src/styles/tokens/scales.css` |
| `--spacing-touch` | Kích thước điều khiển | `48px` | `48px` | `48px` | `min-h-touch` | `src/styles/tokens/scales.css` |
| `--status-inset` | Vùng an toàn | `max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px))` | `max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px))` | `max(env(safe-area-inset-top, 0px), var(--android-inset-top, 32px))` | — | `src/styles/tokens/components.css` |
| `--surface-active` | Biến giao diện | `#E2E9F5` | `#263345` | `#263345` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--surface-active-dark` | Biến giao diện | `#263345` | `#263345` | `#263345` | — | `src/styles/tokens/primitives.css` |
| `--surface-active-light` | Biến giao diện | `#E2E9F5` | `#E2E9F5` | `#E2E9F5` | — | `src/styles/tokens/primitives.css` |
| `--surface-paper-bg` | Bề mặt giấy | `#FBFCFD` | `#FBFCFD` | `#18202B` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/primitives.css` |
| `--surface-paper-border` | Bề mặt giấy | `#D9E0EA` | `#D9E0EA` | `#2C3746` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/primitives.css` |
| `--surface-paper-card` | Bề mặt giấy | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | — | `src/styles/tokens/primitives.css` |
| `--surface-paper-fg` | Bề mặt giấy | `#14213D` | `#14213D` | `#EEF2F8` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/primitives.css` |
| `--surface-paper-raised` | Bề mặt giấy | `#F1F5FB` | `#F1F5FB` | `#F1F5FB` | — | `src/styles/tokens/primitives.css` |
| `--surface-paper-recessed` | Bề mặt giấy | `#EEF2F8` | `#EEF2F8` | `#141B24` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/primitives.css` |
| `--text-body` | Kiểu chữ | `0.9375rem` | `0.9375rem` | `0.9375rem` | `text-body` | `src/styles/tokens/scales.css` |
| `--text-body--line-height` | Kiểu chữ | `1.5rem` | `1.5rem` | `1.5rem` | `text-body` | `src/styles/tokens/scales.css` |
| `--text-caption` | Kiểu chữ | `0.75rem` | `0.75rem` | `0.75rem` | `text-caption` | `src/styles/tokens/scales.css` |
| `--text-caption--line-height` | Kiểu chữ | `1rem` | `1rem` | `1rem` | `text-caption` | `src/styles/tokens/scales.css` |
| `--text-display` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-display` | `src/styles/tokens/scales.css` |
| `--text-display--line-height` | Kiểu chữ | `2.125rem` | `2.125rem` | `2.125rem` | `text-display` | `src/styles/tokens/scales.css` |
| `--text-headline` | Kiểu chữ | `1.375rem` | `1.375rem` | `1.375rem` | `text-headline` | `src/styles/tokens/scales.css` |
| `--text-headline--line-height` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-headline` | `src/styles/tokens/scales.css` |
| `--text-hero` | Kiểu chữ | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `text-hero` | `src/styles/tokens/scales.css` |
| `--text-hero--line-height` | Kiểu chữ | `1.14` | `1.14` | `1.14` | `text-hero` | `src/styles/tokens/scales.css` |
| `--text-label` | Kiểu chữ | `0.8125rem` | `0.8125rem` | `0.8125rem` | `text-label` | `src/styles/tokens/scales.css` |
| `--text-label--line-height` | Kiểu chữ | `1.125rem` | `1.125rem` | `1.125rem` | `text-label` | `src/styles/tokens/scales.css` |
| `--text-muted` | Màu chữ | `#5B6880` | `#9AA8BD` | `#9AA8BD` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--text-muted-dark` | Màu chữ | `#9AA8BD` | `#9AA8BD` | `#9AA8BD` | — | `src/styles/tokens/primitives.css` |
| `--text-muted-light` | Màu chữ | `#5B6880` | `#5B6880` | `#5B6880` | — | `src/styles/tokens/primitives.css` |
| `--text-primary` | Màu chữ | `#14213D` | `#EEF2F8` | `#EEF2F8` | `text-[var(--text-primary)]` | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--text-primary-dark` | Màu chữ | `#EEF2F8` | `#EEF2F8` | `#EEF2F8` | — | `src/styles/tokens/primitives.css` |
| `--text-reading` | Kiểu chữ | `1rem` | `1rem` | `1rem` | `text-reading` | `src/styles/tokens/scales.css` |
| `--text-reading--line-height` | Kiểu chữ | `1.625rem` | `1.625rem` | `1.625rem` | `text-reading` | `src/styles/tokens/scales.css` |
| `--text-secondary` | Màu chữ | `#44516A` | `#BCC7D8` | `#BCC7D8` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--text-secondary-dark` | Màu chữ | `#BCC7D8` | `#BCC7D8` | `#BCC7D8` | — | `src/styles/tokens/primitives.css` |
| `--text-secondary-light` | Màu chữ | `#44516A` | `#44516A` | `#44516A` | — | `src/styles/tokens/primitives.css` |
| `--text-subhead` | Kiểu chữ | `1.25rem` | `1.25rem` | `1.25rem` | `text-subhead` | `src/styles/tokens/scales.css` |
| `--text-subhead--line-height` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-subhead` | `src/styles/tokens/scales.css` |
| `--text-title` | Kiểu chữ | `1.0625rem` | `1.0625rem` | `1.0625rem` | `text-title` | `src/styles/tokens/scales.css` |
| `--text-title--line-height` | Kiểu chữ | `1.5rem` | `1.5rem` | `1.5rem` | `text-title` | `src/styles/tokens/scales.css` |
| `--today-heading-lg` | Biến giao diện | — | — | — | — | `src/features/dashboard/dashboard.css` |
| `--type-body` | Kiểu chữ | `0.9375rem` | `0.9375rem` | `0.9375rem` | `text-body` | `src/styles/tokens/scales.css` |
| `--type-body-lh` | Kiểu chữ | `1.5rem` | `1.5rem` | `1.5rem` | `text-body` | `src/styles/tokens/scales.css` |
| `--type-caption` | Kiểu chữ | `0.75rem` | `0.75rem` | `0.75rem` | `text-caption` | `src/styles/tokens/scales.css` |
| `--type-caption-lh` | Kiểu chữ | `1rem` | `1rem` | `1rem` | `text-caption` | `src/styles/tokens/scales.css` |
| `--type-display` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-display` | `src/styles/tokens/scales.css` |
| `--type-display-lh` | Kiểu chữ | `2.125rem` | `2.125rem` | `2.125rem` | `text-display` | `src/styles/tokens/scales.css` |
| `--type-headline` | Kiểu chữ | `1.375rem` | `1.375rem` | `1.375rem` | `text-headline` | `src/styles/tokens/scales.css` |
| `--type-headline-lh` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-headline` | `src/styles/tokens/scales.css` |
| `--type-hero` | Kiểu chữ | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)` | `text-hero` | `src/styles/tokens/scales.css` |
| `--type-hero-lh` | Kiểu chữ | `1.14` | `1.14` | `1.14` | `text-hero` | `src/styles/tokens/scales.css` |
| `--type-label` | Kiểu chữ | `0.8125rem` | `0.8125rem` | `0.8125rem` | `text-label` | `src/styles/tokens/scales.css` |
| `--type-label-lh` | Kiểu chữ | `1.125rem` | `1.125rem` | `1.125rem` | `text-label` | `src/styles/tokens/scales.css` |
| `--type-reading` | Kiểu chữ | `1rem` | `1rem` | `1rem` | `text-reading` | `src/styles/tokens/scales.css` |
| `--type-reading-lh` | Kiểu chữ | `1.625rem` | `1.625rem` | `1.625rem` | `text-reading` | `src/styles/tokens/scales.css` |
| `--type-subhead` | Kiểu chữ | `1.25rem` | `1.25rem` | `1.25rem` | `text-subhead` | `src/styles/tokens/scales.css` |
| `--type-subhead-lh` | Kiểu chữ | `1.75rem` | `1.75rem` | `1.75rem` | `text-subhead` | `src/styles/tokens/scales.css` |
| `--type-title` | Kiểu chữ | `1.0625rem` | `1.0625rem` | `1.0625rem` | `text-title` | `src/styles/tokens/scales.css` |
| `--type-title-lh` | Kiểu chữ | `1.5rem` | `1.5rem` | `1.5rem` | `text-title` | `src/styles/tokens/scales.css` |
| `--visible-height` | Vùng nhìn và bàn phím | Khi chạy | Khi chạy | Khi chạy | — | `src/app/useImeSafeFocus.ts` |
| `--visible-top` | Vùng nhìn và bàn phím | Khi chạy | Khi chạy | Khi chạy | — | `src/app/useImeSafeFocus.ts` |
| `--warn` | Trạng thái phản hồi | `#814B00` | `#EEB355` | `#EEB355` | `text-[var(--warn)]` | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--warn-dark` | Trạng thái phản hồi | `#EEB355` | `#EEB355` | `#EEB355` | — | `src/styles/tokens/primitives.css` |
| `--warn-soft` | Trạng thái phản hồi | `rgba(224, 159, 62, 0.12)` | `rgba(224, 159, 62, 0.12)` | `rgba(224, 159, 62, 0.12)` | — | `src/styles/tokens/modes.css`<br>`src/styles/tokens/semantic.css` |
| `--z-base` | Thứ tự lớp | `0` | `0` | `0` | `z-(--z-base)` | `src/styles/tokens/scales.css` |
| `--z-content` | Thứ tự lớp | `4` | `4` | `4` | `z-(--z-content)` | `src/styles/tokens/scales.css` |
| `--z-front` | Thứ tự lớp | `50` | `50` | `50` | `z-(--z-front)` | `src/styles/tokens/scales.css` |
| `--z-modal` | Thứ tự lớp | `40` | `40` | `40` | `z-(--z-modal)` | `src/styles/tokens/scales.css` |
| `--z-overlay` | Thứ tự lớp | `8` | `8` | `8` | `z-(--z-overlay)` | `src/styles/tokens/scales.css` |
| `--z-panel` | Thứ tự lớp | `25` | `25` | `25` | — | `src/styles/tokens/scales.css` |
| `--z-popover` | Thứ tự lớp | `35` | `35` | `35` | `z-(--z-popover)` | `src/styles/tokens/scales.css` |
| `--z-status` | Thứ tự lớp | `30` | `30` | `30` | `z-(--z-status)` | `src/styles/tokens/scales.css` |
| `--z-toolbar` | Thứ tự lớp | `20` | `20` | `20` | `z-(--z-toolbar)` | `src/styles/tokens/scales.css` |

## Vùng giấy của Hybrid

Các khai báo chung với Ivory áp dụng trong `.ash-paper-surface`.

| Token | Khai báo | Giá trị |
| --- | --- | --- |
| `--accent` | `var(--accent-light)` | `#1F4AA8` |
| `--accent-active` | `var(--accent-active-light)` | `#102B66` |
| `--accent-hover` | `var(--accent-light-hover)` | `#173A87` |
| `--accent-on-soft` | `var(--accent-hover)` | `#173A87` |
| `--accent-soft` | `var(--accent-soft-light)` | `#E6EDFA` |
| `--accent-soft-active` | `var(--accent-soft-active-light)` | `#DCE7FB` |
| `--active-pill-bg` | `var(--bg-card)` | `#FFFFFF` |
| `--active-pill-border` | `rgba(20, 33, 61, 0.14)` | `rgba(20, 33, 61, 0.14)` |
| `--active-pill-shadow` | `var(--shadow-2)` | `0 1px 3px rgba(20, 33, 61, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)` |
| `--ash-border` | `var(--border)` | `#D9E0EA` |
| `--ash-surface-alt` | `var(--bg-raised)` | `#F1F5FB` |
| `--bg-card` | `var(--bg-card-telemetry)` | `#FFFFFF` |
| `--bg-card-telemetry` | `var(--surface-paper-card)` | `#FFFFFF` |
| `--bg-page` | `var(--surface-paper-bg)` | `#FBFCFD` |
| `--bg-raised` | `var(--surface-paper-raised)` | `#F1F5FB` |
| `--bg-recessed` | `var(--surface-paper-recessed)` | `#EEF2F8` |
| `--bg-sidebar` | `var(--surface-paper-recessed)` | `#EEF2F8` |
| `--border` | `var(--surface-paper-border)` | `#D9E0EA` |
| `--border-input` | `var(--border-input-light)` | `#7A889E` |
| `--border-strong` | `rgba(20, 33, 61, 0.24)` | `rgba(20, 33, 61, 0.24)` |
| `--btn-primary-bg` | `var(--accent)` | `#1F4AA8` |
| `--btn-primary-fg` | `var(--btn-primary-fg-light)` | `#FFFFFF` |
| `--coral` | `#AF3834` | `#AF3834` |
| `--danger` | `#A32C29` | `#A32C29` |
| `--danger-soft` | `rgba(217, 83, 79, 0.10)` | `rgba(217, 83, 79, 0.10)` |
| `--disabled-bg` | `var(--bg-recessed)` | `#EEF2F8` |
| `--disabled-border` | `var(--border)` | `#D9E0EA` |
| `--disabled-fg` | `var(--text-muted)` | `#5B6880` |
| `--due` | `var(--due-light)` | `#8A4A10` |
| `--focus-ring` | `var(--focus-ring-light)` | `#C2571A` |
| `--info` | `#155D89` | `#155D89` |
| `--info-soft` | `rgba(74, 163, 223, 0.10)` | `rgba(74, 163, 223, 0.10)` |
| `--inset-top` | `var(--shadow-1)` | `0 1px 2px rgba(20, 33, 61, 0.05)` |
| `--iso-anticholinergic` | `var(--iso-anticholinergic-light)` | `#1D7A4C` |
| `--iso-antiemetic` | `var(--iso-antiemetic-light)` | `#B85042` |
| `--iso-benzo` | `var(--iso-benzo-light)` | `#C2510A` |
| `--iso-induction` | `var(--iso-induction-light)` | `#A66F00` |
| `--iso-local` | `var(--iso-local-light)` | `#5A677A` |
| `--iso-misc` | `var(--iso-misc-light)` | `#64748B` |
| `--iso-nmba` | `var(--iso-nmba-light)` | `#C82828` |
| `--iso-opioid` | `var(--iso-opioid-light)` | `#1D64B8` |
| `--iso-vasopressor` | `var(--iso-vasopressor-light)` | `#7E3AF2` |
| `--monitor-capno` | `var(--monitor-capno-light)` | `#A8610D` |
| `--monitor-ecg` | `var(--monitor-ecg-light)` | `#287951` |
| `--monitor-spo2` | `var(--monitor-spo2-light)` | `#2078AD` |
| `--ok` | `#216442` | `#216442` |
| `--ok-soft` | `rgba(76, 168, 122, 0.10)` | `rgba(76, 168, 122, 0.10)` |
| `--shadow-1` | `0 1px 2px rgba(20, 33, 61, 0.05)` | `0 1px 2px rgba(20, 33, 61, 0.05)` |
| `--shadow-2` | `0 1px 3px rgba(20, 33, 61, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)` | `0 1px 3px rgba(20, 33, 61, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.92)` |
| `--shadow-3` | `0 12px 32px rgba(20, 33, 61, 0.12)` | `0 12px 32px rgba(20, 33, 61, 0.12)` |
| `--shadow-float` | `var(--shadow-3)` | `0 12px 32px rgba(20, 33, 61, 0.12)` |
| `--surface-active` | `var(--surface-active-light)` | `#E2E9F5` |
| `--text-muted` | `var(--text-muted-light)` | `#5B6880` |
| `--text-primary` | `var(--surface-paper-fg)` | `#14213D` |
| `--text-secondary` | `var(--text-secondary-light)` | `#44516A` |
| `--warn` | `#814B00` | `#814B00` |
| `--warn-soft` | `rgba(224, 159, 62, 0.12)` | `rgba(224, 159, 62, 0.12)` |

## Biến thể theo ngữ cảnh

| Token | Điều kiện và selector | Khai báo |
| --- | --- | --- |
| `--btn-primary-bg` | `@media (prefers-contrast: more) > :where(:root), [data-theme], [data-surface-mode="hybrid"] .ash-paper-surface` | `var(--accent-hover)` |
| `--control-compact` | `@media (width < 768px), (any-pointer: coarse) > :root, [data-theme]` | `var(--control-touch)` |
| `--control-min` | `@media (width < 768px), (any-pointer: coarse) > :root, [data-theme]` | `var(--control-touch)` |
| `--control-min` | `:root[data-ime-open] .ime-actions, :root[data-ime-open] .reader-toc > form > div:last-child, :root[data-ime-open] .inline-cloze-drawer > :last-child` | `var(--control-touch)` |
| `--control-min` | `:root[data-ime-open] .rs-row.ime-actions button` | `var(--control-touch)` |
| `--control-min` | `:root[data-ime-open] .rs-editor-submit-stack .ash-btn` | `var(--control-touch)` |
| `--control-min` | `:root[data-ime-open] .annotation-footer button` | `var(--control-touch)` |
| `--dialog-bottom` | `:root[data-ime-open] dialog.overlay-fullscreen` | `8px` |
| `--dialog-limit` | `@media (width < 768px) > dialog.cmd-dialog` | `calc(var(--visible-height, 100dvh) - var(--dialog-top) - max(24px, var(--dock-inset)))` |
| `--dialog-limit` | `:root[data-ime-open] dialog.cmd-dialog` | `calc(var(--visible-height, 100dvh) - var(--dialog-top) - var(--space-8))` |
| `--focus-ring` | `@media (forced-colors: active) > :root, [data-theme], .ash-paper-surface` | `Highlight` |
| `--focus-ring` | `@media (forced-colors: active) > .pdf-reader, .pdf-reader .ash-paper-surface` | `Highlight` |
| `--hl-amber-edge` | `.pdf-page-surface[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-amber-edge-dark)` |
| `--hl-amber-edge` | `.pdf-page-surface:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-amber-edge-light)` |
| `--hl-amber-fill` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-amber-fill-dark)` |
| `--hl-amber-fill` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-amber-fill-light)` |
| `--hl-amber-swatch` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-amber-swatch-dark)` |
| `--hl-amber-swatch` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-amber-swatch-light)` |
| `--hl-cobalt-edge` | `.pdf-page-surface[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-cobalt-edge-dark)` |
| `--hl-cobalt-edge` | `.pdf-page-surface:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-cobalt-edge-light)` |
| `--hl-cobalt-fill` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-cobalt-fill-dark)` |
| `--hl-cobalt-fill` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-cobalt-fill-light)` |
| `--hl-cobalt-swatch` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-cobalt-swatch-dark)` |
| `--hl-cobalt-swatch` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-cobalt-swatch-light)` |
| `--hl-emerald-edge` | `.pdf-page-surface[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-emerald-edge-dark)` |
| `--hl-emerald-edge` | `.pdf-page-surface:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-emerald-edge-light)` |
| `--hl-emerald-fill` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-emerald-fill-dark)` |
| `--hl-emerald-fill` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-emerald-fill-light)` |
| `--hl-emerald-swatch` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-emerald-swatch-dark)` |
| `--hl-emerald-swatch` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-emerald-swatch-light)` |
| `--hl-rose-edge` | `.pdf-page-surface[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-rose-edge-dark)` |
| `--hl-rose-edge` | `.pdf-page-surface:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-rose-edge-light)` |
| `--hl-rose-fill` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-rose-fill-dark)` |
| `--hl-rose-fill` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-rose-fill-light)` |
| `--hl-rose-swatch` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-rose-swatch-dark)` |
| `--hl-rose-swatch` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-rose-swatch-light)` |
| `--hl-teal-edge` | `.pdf-page-surface[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-teal-edge-dark)` |
| `--hl-teal-edge` | `.pdf-page-surface:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-teal-edge-light)` |
| `--hl-teal-fill` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-teal-fill-dark)` |
| `--hl-teal-fill` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-teal-fill-light)` |
| `--hl-teal-swatch` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--hl-teal-swatch-dark)` |
| `--hl-teal-swatch` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--hl-teal-swatch-light)` |
| `--oc-height` | `@container oc-editor (width < 50rem) > .oc-editor .oc-scroll` | `max(108px, calc(42dvh - var(--oc-pad) * 2))` |
| `--oc-height` | `@media (max-height: 540px) > .oc-editor .oc-scroll` | `max(108px, calc(42dvh - var(--oc-pad) * 2))` |
| `--oc-pad` | `@media (pointer: coarse) > .oc-editor .oc-scroll` | `var(--control-touch)` |
| `--pdf-link-focus-ink` | `@media (forced-colors: active) > :root, [data-theme], .ash-paper-surface` | `Highlight` |
| `--reader-backdrop` | `.pdf-reader[data-immersive="true"][data-reading-tone="night"]` | `var(--reader-backdrop-night)` |
| `--reader-backdrop` | `.pdf-reader[data-immersive="true"][data-reading-tone="sepia"]` | `var(--reader-backdrop-sepia)` |
| `--reader-page-ink` | `.library-layout:has(.pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])), .pdf-reader[data-reading-tone="night"]:not([data-peek-original="true"])` | `var(--reader-tone-night-fg)` |
| `--reader-page-ink` | `.library-layout:has(.pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])), .pdf-reader:is([data-reading-tone="original"], [data-reading-tone="sepia"], [data-reading-tone][data-peek-original="true"])` | `var(--reader-tone-original-fg)` |
| `--reader-page-ink` | `.pdf-reader[data-reading-tone="sepia"]:not([data-peek-original="true"])` | `var(--reader-tone-sepia-fg)` |
| `--safe-foot` | `:root[data-ime-open] .ash-shell` | `8px` |
| `--today-heading-lg` | `@media (width >= 1024px) > .today-heading` | `var(--type-hero)` |

## Biến do IME và viewport cấp khi chạy

| Token | Giá trị từ setProperty | Nguồn |
| --- | --- | --- |
| `--android-inset-bottom` | `${bottom}px` | `src/app/useImeSafeFocus.ts` |
| `--android-inset-top` | `${Math.ceil(native.top / dpr)}px` | `src/app/useImeSafeFocus.ts` |
| `--ime-inset` | `${open ? inset : 0}px` | `src/app/useImeSafeFocus.ts` |
| `--visible-height` | `${height}px` | `src/app/useImeSafeFocus.ts` |
| `--visible-top` | `${top}px` | `src/app/useImeSafeFocus.ts` |

## Cặp màu chữ và nền

Các cặp token cùng xuất hiện trong một selector CSS hoặc style. Tỉ số dựa trên độ chói tương đối sRGB của hai màu đục. Cột Hybrid dùng nền mặc định của trang, cột Hybrid trên giấy dùng màu trong vùng giấy. Một cặp có thể chỉ xuất hiện ở một trong hai vùng. Dấu — chỉ cặp cần biết thêm nền bên dưới. Cần kiểm riêng các trạng thái và ảnh thực tế.

| Chữ | Nền | Ivory | Hybrid | Obsidian | Hybrid trên giấy |
| --- | --- | --- | --- | --- | --- |
| `--accent` | `--accent-soft` | 6,86:1 | 7,28:1 | 7,28:1 | 6,86:1 |
| `--accent-on-soft` | `--accent-soft` | 8,97:1 | 8,81:1 | 8,81:1 | 8,97:1 |
| `--accent-on-soft` | `--accent-soft-active` | 8,47:1 | 7,60:1 | 7,60:1 | 8,47:1 |
| `--bg-page` | `--danger` | 6,93:1 | 7,78:1 | 7,78:1 | 6,93:1 |
| `--bg-page` | `--ok` | 6,89:1 | 8,89:1 | 8,89:1 | 6,89:1 |
| `--bg-page` | `--text-primary` | 15,55:1 | 16,31:1 | 16,31:1 | 15,55:1 |
| `--btn-primary-fg` | `--accent` | 8,07:1 | 9,49:1 | 9,49:1 | 8,07:1 |
| `--btn-primary-fg` | `--accent-active` | 13,47:1 | 7,60:1 | 7,60:1 | 13,47:1 |
| `--btn-primary-fg` | `--accent-hover` | 10,54:1 | 11,48:1 | 11,48:1 | 10,54:1 |
| `--btn-primary-fg` | `--btn-primary-bg` | 8,07:1 | 9,49:1 | 9,49:1 | 8,07:1 |
| `--btn-primary-fg` | `--due` | 6,85:1 | 9,37:1 | 9,37:1 | 6,85:1 |
| `--btn-primary-fg` | `--warn` | 7,14:1 | 9,11:1 | 9,11:1 | 7,14:1 |
| `--danger` | `--bg-card` | 7,12:1 | 6,97:1 | 6,97:1 | 7,12:1 |
| `--danger` | `--bg-raised` | 6,51:1 | 6,57:1 | 6,57:1 | 6,51:1 |
| `--danger` | `--danger-soft` | — | — | — | — |
| `--danger` | `--surface-active` | 5,83:1 | 5,43:1 | 5,43:1 | 5,83:1 |
| `--danger-action-fg` | `--danger-action` | 5,92:1 | 5,92:1 | 5,92:1 | 5,92:1 |
| `--danger-action-fg` | `--danger-active` | 9,47:1 | 9,47:1 | 9,47:1 | 9,47:1 |
| `--danger-action-fg` | `--danger-hover` | 7,42:1 | 7,42:1 | 7,42:1 | 7,42:1 |
| `--disabled-fg` | `--bg-recessed` | 5,00:1 | 7,19:1 | 7,19:1 | 5,00:1 |
| `--disabled-fg` | `--disabled-bg` | 5,00:1 | 7,19:1 | 7,19:1 | 5,00:1 |
| `--info` | `--info-soft` | — | — | — | — |
| `--mark-ink` | `--mark-paper` | 9,93:1 | 9,93:1 | 9,93:1 | 9,93:1 |
| `--mask-fg` | `--mask-idle` | 9,47:1 | 9,47:1 | 9,47:1 | 9,47:1 |
| `--ok` | `--bg-card` | 7,08:1 | 7,96:1 | 7,96:1 | 7,08:1 |
| `--ok` | `--ok-soft` | — | — | — | — |
| `--reader-tone-night-fg` | `--reader-tone-night-bg` | 13,51:1 | 13,51:1 | 13,51:1 | 13,51:1 |
| `--reader-tone-original-fg` | `--surface-paper-card` | 17,76:1 | 17,76:1 | 17,76:1 | 17,76:1 |
| `--reader-tone-sepia-fg` | `--reader-tone-sepia-bg` | 14,01:1 | 14,01:1 | 14,01:1 | 14,01:1 |
| `--surface-paper-fg` | `--surface-paper-bg` | 15,55:1 | 15,55:1 | 14,60:1 | 15,55:1 |
| `--text-muted` | `--bg-card` | 5,62:1 | 6,80:1 | 6,80:1 | 5,62:1 |
| `--text-muted` | `--bg-page` | 5,47:1 | 7,60:1 | 7,60:1 | 5,47:1 |
| `--text-muted` | `--bg-raised` | 5,14:1 | 6,41:1 | 6,41:1 | 5,14:1 |
| `--text-muted` | `--bg-recessed` | 5,00:1 | 7,19:1 | 7,19:1 | 5,00:1 |
| `--text-muted` | `--bg-sidebar` | 5,00:1 | 7,91:1 | 7,91:1 | 5,00:1 |
| `--text-primary` | `--accent-soft` | 13,58:1 | 11,66:1 | 11,66:1 | 13,58:1 |
| `--text-primary` | `--accent-soft-active` | 12,83:1 | 10,05:1 | 10,05:1 | 12,83:1 |
| `--text-primary` | `--active-pill-bg` | 15,97:1 | 13,76:1 | 13,76:1 | 15,97:1 |
| `--text-primary` | `--bg-card` | 15,97:1 | 14,60:1 | 14,60:1 | 15,97:1 |
| `--text-primary` | `--bg-page` | 15,55:1 | 16,31:1 | 16,31:1 | 15,55:1 |
| `--text-primary` | `--bg-raised` | 14,60:1 | 13,76:1 | 13,76:1 | 14,60:1 |
| `--text-primary` | `--bg-recessed` | 14,22:1 | 15,42:1 | 15,42:1 | 14,22:1 |
| `--text-primary` | `--danger-soft` | — | — | — | — |
| `--text-primary` | `--ok-soft` | — | — | — | — |
| `--text-primary` | `--reader-glass-pill-bg` | — | — | — | — |
| `--text-primary` | `--surface-active` | 13,09:1 | 11,38:1 | 11,38:1 | 13,09:1 |
| `--text-primary` | `--warn-soft` | — | — | — | — |
| `--text-primary-dark` | `--bg-page-dark` | 16,31:1 | 16,31:1 | 16,31:1 | 16,31:1 |
| `--text-secondary` | `--bg-card` | 7,98:1 | 9,61:1 | 9,61:1 | 7,98:1 |
| `--text-secondary` | `--bg-page` | 7,77:1 | 10,73:1 | 10,73:1 | 7,77:1 |
| `--text-secondary` | `--bg-raised` | 7,30:1 | 9,05:1 | 9,05:1 | 7,30:1 |
| `--text-secondary` | `--bg-recessed` | 7,10:1 | 10,15:1 | 10,15:1 | 7,10:1 |
| `--warn` | `--bg-card` | 7,14:1 | 8,76:1 | 8,76:1 | 7,14:1 |
| `--warn` | `--warn-soft` | — | — | — | — |

## Cách giảm nợ

So sánh từng vị trí dựa trên tệp, selector hoặc cấu trúc JSX, thuộc tính và giá trị vi phạm. Với style, mốc khóa vị trí để cho phép thay giá trị tại chỗ. Chỉ khi đối chiếu nền phiên bản 2 lên 3 mới bỏ trị số width trong ngữ cảnh @media và vẫn giữ chiều biên (trên, dưới, hai đầu); mốc phiên bản 3 so với 3 khớp chính xác toàn bộ chuỗi. Các dấu vết giống nhau được đếm riêng.

CI đối chiếu SHA nền của PR hoặc SHA trước push. Khi chạy thủ công, cục bộ hoặc không có SHA hợp lệ, bộ kiểm tìm tổ tiên chung với origin/main. Nếu tổ tiên là HEAD, bộ kiểm dùng cha thứ nhất. Thiếu lịch sử tin cậy sẽ làm kiểm tra thất bại. Lần khởi tạo #181 dùng cây src đã xác minh của RM-15b.

Tỷ lệ spacing D2 tính mọi khai báo margin, padding và gap trong CSS, kể cả reset. Trần vẫn là 20%. Khai báo có cả biến và số được báo riêng. Mốc theo vị trí bỏ qua reset như 0, auto, inherit, env(safe-area-inset-top, 0px) và 0 var(--space-4). Số đo khác 0 trong hàm hoặc fallback vẫn bị kiểm.

Mẫu số vùng chạm gồm min-height 48 px trong CSS, style và utility tương đương, kể cả min-h-12 và min-h-[48px]. Chỉ lớp min-h-touch được dùng thật mới tính vào tử số.

Xem vị trí bằng `node scripts/design-system/ds-metrics.mjs --details`. Sau khi xóa nợ, chạy `node scripts/design-system/ds-metrics.mjs --prune` để thu hẹp mốc đã đối chiếu với Git.

## Trần và ngoại lệ bề rộng

Trần theo D2 cho width @media là 6 (đạt #186), radius là 7 (đạt #226) và duration là 5 (đạt RM-19); @container có trần riêng 24. Mục tiêu tối đa 60 style động và min-h-touch ≥ 90% khai báo 48 px đã đạt trong W3.

Danh sách cho phép dùng chung cho `@media` (thang 6 mốc `{375,480,600,768,900,1024}px`) và `@container` (thang 3 mốc `{17,36,50}rem`): chỉ miễn nợ khi nguồn là tệp CSS viết thường, không chú thích chen, mọi tổ tiên `@media`/`@container` có bề rộng đều chuẩn, và biểu thức bề rộng đúng dạng khoảng không hở `width < N`, `width >= N` hoặc `N <= width < M` (`N < M`). Riêng `@media` cho phép một hay nhiều vế cách nhau bằng dấu phẩy, mỗi vế nối bằng `and` với tối đa một biểu thức `width` (ít nhất một vế có `width`) và phần còn lại chỉ gồm `pointer`, `any-pointer`, `hover`, `any-hover`, `orientation`, `prefers-*` (không media type, `not`, `only`, `or`); riêng `@container` chỉ gồm tên tùy chọn và đúng một biểu thức `width` (không `style()`, `not`, `or`, `and`). Mọi dạng khác (gồm `sm:`/`max-sm:`/`xl:`/`2xl:`, biến thể Tailwind tùy ý, `@xs:`..`@7xl:`, `@import` kèm width và `inline-size`) vẫn bị tính là nợ và chặn; trần 6 mốc `@media` và 24 mốc `@container` giữ nguyên.

Bộ kiểm thang chữ phân tích tĩnh trong từng tệp, không lần theo chuỗi ghép lúc chạy hay hằng biến truyền qua nhiều tệp.
