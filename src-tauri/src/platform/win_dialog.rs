use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use windows_sys::Win32::Foundation::FALSE;
use windows_sys::Win32::UI::Controls::Dialogs::{
    CommDlgExtendedError, GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
    OPENFILENAMEW,
};

const PDF_FILTER_SPEC: &str = "Tài liệu PDF (*.pdf)\0*.pdf\0\0";
const PICKER_TITLE: &str = "Chọn tài liệu PDF\0";
const IMAGE_FILTER_SPEC: &str =
    "Ảnh thẻ học (*.png;*.jpg;*.jpeg;*.webp)\0*.png;*.jpg;*.jpeg;*.webp\0\0";
const IMAGE_PICKER_TITLE: &str = "Chọn ảnh cho thẻ học\0";
const MAX_WIN32_PATH_UTF16: usize = 4096;

fn encode_utf16_units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn decode_selected_wide_path(buf: &[u16]) -> Option<PathBuf> {
    let nul_pos = buf.iter().position(|&unit| unit == 0).unwrap_or(buf.len());
    if nul_pos == 0 {
        return None;
    }
    Some(PathBuf::from(OsString::from_wide(&buf[..nul_pos])))
}

fn pick_open_file_dialog(filter_spec: &str, title: &str) -> Result<Option<PathBuf>, String> {
    let filter_wide = encode_utf16_units(filter_spec);
    let title_wide = encode_utf16_units(title);
    let mut file_buf = vec![0u16; MAX_WIN32_PATH_UTF16];

    let mut ofn = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter_wide.as_ptr(),
        nFilterIndex: 1,
        lpstrFile: file_buf.as_mut_ptr(),
        nMaxFile: file_buf.len() as u32,
        lpstrTitle: title_wide.as_ptr(),
        Flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        ..Default::default()
    };

    // SAFETY: All wide string pointers remain valid and unmoved across the synchronous modal call,
    // `file_buf` is mutable with `nMaxFile` matching its UTF-16 element length, and `lStructSize`
    // equals the exact size of `OPENFILENAMEW`.
    let accepted = unsafe { GetOpenFileNameW(&mut ofn) };
    if accepted != FALSE {
        return Ok(decode_selected_wide_path(&file_buf));
    }

    // SAFETY: `CommDlgExtendedError` inspects thread-local common dialog status with no pointers.
    let err_code = unsafe { CommDlgExtendedError() };
    if err_code == 0 {
        Ok(None)
    } else {
        Err(format!(
            "Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x{err_code:04X})"
        ))
    }
}

pub fn pick_pdf_file_dialog() -> Result<Option<PathBuf>, String> {
    pick_open_file_dialog(PDF_FILTER_SPEC, PICKER_TITLE)
}

pub fn pick_image_file_dialog() -> Result<Option<PathBuf>, String> {
    pick_open_file_dialog(IMAGE_FILTER_SPEC, IMAGE_PICKER_TITLE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_double_nul_terminated_unicode_pdf_filter() {
        let units = encode_utf16_units(PDF_FILTER_SPEC);
        assert!(units.ends_with(&[0, 0]));
        let nul_count = units.iter().filter(|&&u| u == 0).count();
        assert_eq!(nul_count, 3);
    }

    #[test]
    fn decodes_wide_path_with_vietnamese_characters_and_handles_empty() {
        assert_eq!(decode_selected_wide_path(&[0, 0, 0]), None);

        let sample = r"D:\Thư viện\Gây mê hồi sức (ấn bản 2).pdf";
        let mut buf = encode_utf16_units(sample);
        buf.extend_from_slice(&[0, 65, 66, 0]);
        assert_eq!(
            decode_selected_wide_path(&buf),
            Some(PathBuf::from(sample))
        );
    }

    #[test]
    fn encodes_double_nul_terminated_unicode_image_filter() {
        let units = encode_utf16_units(IMAGE_FILTER_SPEC);
        assert!(units.ends_with(&[0, 0]));
        let nul_count = units.iter().filter(|&&u| u == 0).count();
        assert_eq!(nul_count, 3);
        assert!(IMAGE_FILTER_SPEC.contains("*.png;*.jpg;*.jpeg;*.webp"));
    }
}
