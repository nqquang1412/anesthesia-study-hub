//! Bộ nhớ đệm chỉ giữ băm và dấu nhận dạng của tệp đã đọc, không giữ handle,
//! đường dẫn, kết quả khớp trang hay quyền đọc.
use super::{Book, Failure};
use ash_core::library::{
    PdfEngine, PdfError,
    pdf_engine::{hash_pdf_file, open_pdf_for_read},
};
use ash_storage::StorageLayout;
use lru::LruCache;
use std::fs::{self, File};
use std::num::NonZeroUsize;
use std::sync::Mutex;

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
    // Với ổ có độ phân giải thời gian thấp, giữ FILE_SHARE_READ tới lúc trả kết quả.
    // Handle chỉ sống trong yêu cầu này, không đưa vào cache.
    #[cfg(windows)]
    _guard: Option<File>,
}

impl CheckedFile {
    pub(super) fn still_current(&self, layout: &StorageLayout, book: &Book) -> bool {
        open(layout, book).is_ok_and(|(_, now)| self.stamp == now)
    }
}

struct VerifiedHash {
    generation: u64,
    sha: String,
    stamp: Stamp,
}

pub(crate) struct VerifiedFiles {
    hashes: Mutex<LruCache<String, VerifiedHash>>,
    #[cfg(test)]
    pub(super) reads: std::sync::atomic::AtomicUsize,
}

impl Default for VerifiedFiles {
    fn default() -> Self {
        const LIMIT: NonZeroUsize = NonZeroUsize::new(32).unwrap();
        Self {
            hashes: Mutex::new(LruCache::new(LIMIT)),
            #[cfg(test)]
            reads: Default::default(),
        }
    }
}

impl VerifiedFiles {
    pub(super) fn check(
        &self,
        layout: &StorageLayout,
        engine: &PdfEngine,
        generation: u64,
        book: &Book,
        indices: Vec<u32>,
    ) -> Result<CheckedFile, Failure> {
        // Xếp hàng riêng các lần băm đồng thời. Không khóa DB, Practice hoặc PDFium.
        let mut cache = self.hashes.lock().map_err(|_| Failure::InvalidFile)?;
        let (mut file, before) = open(layout, book)?;
        let saved = cache.get(&book.id).filter(|entry| {
            before.cacheable && entry.generation == generation && entry.stamp == before
        });
        let matches = if let Some(entry) = saved {
            entry.sha == book.sha
        } else {
            #[cfg(test)]
            self.reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let (sha, len) = hash_pdf_file(&mut file).map_err(|_| Failure::InvalidFile)?;
            let after = stamp(&file).ok_or(Failure::InvalidFile)?;
            if after != before || len != before.size {
                return Err(Failure::Changed);
            }
            let matches = sha == book.sha;
            if before.cacheable {
                cache.put(book.id.clone(), VerifiedHash { generation, sha, stamp: after });
            }
            matches
        };
        drop(cache);
        if !matches {
            return Err(Failure::DigestMismatch);
        }
        #[cfg(windows)]
        let guard = if before.cacheable {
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
            #[cfg(windows)]
            _guard: guard,
        })
    }
}
