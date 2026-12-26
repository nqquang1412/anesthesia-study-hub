//! Bộ nhớ đệm chỉ giữ băm và dấu nhận dạng của tệp đã đọc, không giữ handle,
//! đường dẫn, kết quả khớp trang hay quyền đọc.
use super::{Book, Failure};
use ash_core::library::{
    PdfEngine, PdfError,
    pdf_engine::{hash_pdf_file_while, open_pdf_for_read},
};
use ash_storage::StorageLayout;
use lru::LruCache;
use std::fs::{self, File};
use std::num::NonZeroUsize;
use std::sync::{Arc, Mutex, atomic::AtomicU64};

#[derive(PartialEq, Eq)]
struct Stamp {
    volume: u64,
    file_id: u64,
    size: u64,
    modified: std::time::SystemTime,
    changed: (i64, i64),
    cacheable: bool,
}

#[cfg(unix)]
fn stamp(file: &File) -> Option<Stamp> {
    use std::os::unix::fs::MetadataExt;
    let md = file.metadata().ok()?;
    Some(Stamp {
        volume: md.dev(),
        file_id: md.ino(),
        size: md.len(),
        modified: md.modified().ok()?,
        changed: (md.ctime(), md.ctime_nsec()),
        cacheable: md.ino() != 0 && md.ctime() > 0,
    })
}

#[cfg(windows)]
fn stamp(file: &File) -> Option<Stamp> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, FILE_BASIC_INFO, FileBasicInfo,
        GetFileInformationByHandle, GetFileInformationByHandleEx, GetVolumeInformationByHandleW,
    };
    let mut id = BY_HANDLE_FILE_INFORMATION::default();
    let mut basic = FILE_BASIC_INFO::default();
    let handle = file.as_raw_handle();
    // SAFETY: file giữ handle còn mở. Hai vùng ghi đúng kiểu và kích thước API yêu cầu.
    let ok = unsafe {
        GetFileInformationByHandle(handle, &mut id) != 0
            && GetFileInformationByHandleEx(
                handle, FileBasicInfo, (&raw mut basic).cast(), size_of::<FILE_BASIC_INFO>() as u32,
            ) != 0
    };
    if !ok {
        return None;
    }
    // FAT/exFAT và ổ không rõ loại có thể làm tròn thời gian ghi. Không dùng
    // dấu thời gian của các ổ này để bỏ qua bước băm.
    let mut name = [0u16; 32];
    let null = std::ptr::null_mut();
    // SAFETY: các đầu ra không dùng đều cho phép NULL. name có đủ chỗ cho số ký tự truyền vào.
    let known = unsafe {
        GetVolumeInformationByHandleW(
            handle, std::ptr::null_mut(), 0, null, null, null,
            name.as_mut_ptr(), name.len() as u32,
        ) != 0
    };
    let ntfs = known && name[..5].iter().copied().eq("NTFS\0".encode_utf16());
    let md = file.metadata().ok()?;
    Some(Stamp {
        volume: id.dwVolumeSerialNumber.into(),
        file_id: (u64::from(id.nFileIndexHigh) << 32) | u64::from(id.nFileIndexLow),
        size: md.len(),
        modified: md.modified().ok()?,
        changed: (basic.ChangeTime, 0),
        cacheable: ntfs && basic.ChangeTime > 0 && (id.nFileIndexHigh != 0 || id.nFileIndexLow != 0),
    })
}

fn open(layout: &StorageLayout, book: &Book) -> Result<(File, Stamp), Failure> {
    ash_storage::validate_book_uuid(&book.id).map_err(|_| Failure::InvalidFile)?;
    let rel = ash_storage::validate_safe_rel_path(&book.rel).map_err(|_| Failure::InvalidFile)?;
    let path = layout.root.join(rel);
    if path.parent() != Some(&layout.library_books_dir) {
        return Err(Failure::InvalidFile);
    }
    for dir in [&layout.root, &layout.root.join("library"), &layout.library_books_dir] {
        let md = fs::symlink_metadata(dir).map_err(|_| Failure::MissingFile)?;
        if !md.is_dir() || crate::is_symlink_or_reparse(&md) {
            return Err(Failure::InvalidFile);
        }
    }
    let file = open_pdf_for_read(&path).map_err(|e| match e {
        PdfError::FileNotFound(_) => Failure::MissingFile,
        _ => Failure::InvalidFile,
    })?;
    let identity = stamp(&file).ok_or(Failure::InvalidFile)?;
    Ok((file, identity))
}

pub(super) struct CheckedFile {
    stamp: Stamp,
    // Bản sao handle chỉ sống trong yêu cầu, chuyển quyền đóng cho PDFium khi đọc tạm.
    pub(super) reader: Option<File>,
}

impl CheckedFile {
    pub(super) fn still_current(&self, layout: &StorageLayout, book: &Book) -> bool {
        open(layout, book).is_ok_and(|(_, now)| self.stamp == now)
    }
}

impl Stamp {
    fn reusable(&self) -> bool {
        // Android có thể ghi nhiều lần trong cùng một nhịp đồng hồ của hệ tệp.
        // Chỉ lưu kết quả nếu dấu thay đổi đã đủ cũ ngay trước khi bắt đầu băm.
        #[cfg(unix)]
        {
            use std::time::{Duration, UNIX_EPOCH};
            let Some(changed) = UNIX_EPOCH.checked_add(Duration::new(
                self.changed.0.max(0) as u64, self.changed.1 as u32,
            )) else { return false };
            self.cacheable && changed.max(self.modified).elapsed()
                .is_ok_and(|age| age >= Duration::from_secs(1))
        }
        #[cfg(windows)]
        { self.cacheable }
    }
}

struct VerifiedHash {
    generation: u64,
    sha: String,
    stamp: Stamp,
}

type HashSlot = Arc<Mutex<Option<VerifiedHash>>>;

pub(crate) struct VerifiedFiles {
    hashes: Mutex<LruCache<String, HashSlot>>,
    pub(super) preview_seq: AtomicU64,
    #[cfg(test)]
    pub(super) reads: std::sync::atomic::AtomicUsize,
}

impl Default for VerifiedFiles {
    fn default() -> Self {
        const LIMIT: NonZeroUsize = NonZeroUsize::new(32).unwrap();
        Self {
            hashes: Mutex::new(LruCache::new(LIMIT)),
            preview_seq: AtomicU64::new(0),
            #[cfg(test)]
            reads: Default::default(),
        }
    }
}

impl VerifiedFiles {
    fn slot(&self, id: &str) -> Result<HashSlot, Failure> {
        let mut slots = self.hashes.lock().map_err(|_| Failure::InvalidFile)?;
        Ok(slots.get_or_insert(id.to_owned(), HashSlot::default).clone())
    }

    pub(super) fn check(
        &self,
        layout: &StorageLayout,
        engine: &PdfEngine,
        snapshot: super::Snapshot,
        book: &Book,
        indices: Vec<u32>,
    ) -> Result<CheckedFile, Failure> {
        // Chỉ gộp các lần đọc cùng sách. Nhả khóa LRU trước khi chạm đĩa.
        let slot = self.slot(&book.id)?;
        let mut cached = slot.lock().map_err(|_| Failure::InvalidFile)?;
        let current = || snapshot.current_preview(self);
        if !current() {
            return Err(Failure::Changed);
        }
        let generation = snapshot.generation;
        let (mut file, before) = open(layout, book)?;
        let reusable = before.reusable();
        let saved = cached.as_ref().filter(|entry| {
            reusable && entry.generation == generation && entry.stamp == before
        });
        let matches = if let Some(entry) = saved {
            entry.sha == book.sha
        } else {
            #[cfg(test)]
            self.reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let (sha, len) = hash_pdf_file_while(&mut file, current).map_err(|_| Failure::InvalidFile)?;
            let after = stamp(&file).ok_or(Failure::InvalidFile)?;
            if after != before || len != before.size {
                return Err(Failure::Changed);
            }
            let matches = sha == book.sha;
            if reusable {
                *cached = Some(VerifiedHash { generation, sha, stamp: after });
            }
            matches
        };
        drop(cached);
        if !matches {
            return Err(Failure::DigestMismatch);
        }
        if !current() {
            return Err(Failure::Changed);
        }
        let reader = if snapshot.preview.is_none() && before.cacheable {
            None
        } else {
            Some(file.try_clone().map_err(|_| Failure::InvalidFile)?)
        };
        // Chính handle vừa kiểm, không mở lại đường dẫn để nạp vào PDFium.
        let count = engine.inspect_pages(file, indices).map_err(|e| match e {
            PdfError::PageOutOfBounds { .. } => Failure::PageCountMismatch,
            _ => Failure::InvalidPdf,
        })?;
        if count != book.count {
            return Err(Failure::PageCountMismatch);
        }
        Ok(CheckedFile {
            stamp: before,
            reader,
        })
    }
}

#[test]
fn busy_hash_slot_never_locks_a_different_book() {
    let files = VerifiedFiles::default();
    let cold = files.slot("a").unwrap();
    let warm = files.slot("b").unwrap();
    let _reading = cold.lock().unwrap();
    assert!(files.slot("a").unwrap().try_lock().is_err());
    let other = files.slot("b").unwrap();
    assert!(Arc::ptr_eq(&warm, &other));
    assert!(other.try_lock().is_ok());
}
