//! Tầng runtime cốt lõi của host `ash-app`:
//! - `state`: trạng thái dùng chung `DbManager` và `AppState`.
//! - `background`: điều phối dịch vụ nền (`BackgroundServicesController`), sao lưu tự động hằng ngày
//!   và helper chụp snapshot CSDL (`snapshot_db_for_auto_backup`).
//! - `cross_book`: dịch vụ lập chỉ mục và truy vấn toàn văn xuyên sách PDF dùng chung.
//! - `restore_runtime`: máy trạng thái sức khỏe kho, cổng hoạt động lưu trữ (`StorageActivityGate`),
//!   lưu trữ vé preflight và điều phối giao dịch khôi phục / cứu hộ.
//!
//! Ranh giới phụ thuộc một chiều trong mã thực thi: `commands/ → runtime/`, không gọi ngược
//! từ `runtime/` sang `commands/`.

pub mod background;
pub mod cross_book;
pub mod restore_runtime;
pub mod state;

use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) fn current_epoch_ms() -> Result<i64, String> {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| format!("system clock error: {e}"))?;
    i64::try_from(dur.as_millis()).map_err(|_| "system clock overflow".to_string())
}
