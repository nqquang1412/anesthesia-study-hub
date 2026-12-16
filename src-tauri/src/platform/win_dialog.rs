use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use windows_sys::Win32::Foundation::FALSE;
use windows_sys::Win32::UI::Controls::Dialogs::{
    CommDlgExtendedError, GetOpenFileNameW, GetSaveFileNameW, OFN_ALLOWMULTISELECT, OFN_EXPLORER,
    OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST, OPENFILENAMEW,
};

const PDF_FILTER_SPEC: &str = "Tài liệu PDF (*.pdf)\0*.pdf\0\0";
const PICKER_TITLE: &str = "Chọn tài liệu PDF\0";
const MULTI_PDF_PICKER_TITLE: &str = "Chọn một hoặc nhiều tài liệu PDF\0";
const IMAGE_FILTER_SPEC: &str =
    "Ảnh thẻ học (*.png;*.jpg;*.jpeg;*.webp)\0*.png;*.jpg;*.jpeg;*.webp\0\0";
const IMAGE_PICKER_TITLE: &str = "Chọn ảnh cho thẻ học\0";
const ZIP_FILTER_SPEC: &str = "Tệp ZIP (*.zip)\0*.zip\0\0";
const ZIP_OPEN_TITLE: &str = "Chọn tệp ZIP để nhập hoặc khôi phục\0";
const ZIP_SAVE_TITLE: &str = "Lưu tệp ZIP\0";
const ZIP_DEF_EXT: &str = "zip\0";
const MAX_WIN32_PATH_UTF16: usize = 4096;
const MAX_WIN32_MULTI_PATH_UTF16: usize = 65_536;
const FNERR_BUFFERTOOSMALL_CODE: u32 = 0x3003;

fn encode_utf16_units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn prepare_prefilled_wide_buffer(default_filename: &str) -> Vec<u16> {
    let mut file_buf = vec![0u16; MAX_WIN32_PATH_UTF16];
    let clean: String = default_filename
        .trim()
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let units = encode_utf16_units(&clean);
    let max_copy = MAX_WIN32_PATH_UTF16.saturating_sub(1);
    let copy_len = units.len().min(max_copy);
    file_buf[..copy_len].copy_from_slice(&units[..copy_len]);
    file_buf
}

fn decode_selected_wide_path(buf: &[u16]) -> Option<PathBuf> {
    let nul_pos = buf.iter().position(|&unit| unit == 0).unwrap_or(buf.len());
    if nul_pos == 0 {
        return None;
    }
    Some(PathBuf::from(OsString::from_wide(&buf[..nul_pos])))
}

pub(crate) fn parse_multi_select_wide_buffer(buf: &[u16]) -> Vec<PathBuf> {
    let mut parts: Vec<OsString> = Vec::new();
    let mut start = 0usize;
    while start < buf.len() {
        let end = match buf[start..].iter().position(|&unit| unit == 0) {
            Some(pos) => start + pos,
            None => buf.len(),
        };
        if end == start {
            break;
        }
        parts.push(OsString::from_wide(&buf[start..end]));
        start = end + 1;
    }
    match parts.len() {
        0 => Vec::new(),
        1 => vec![PathBuf::from(&parts[0])],
        _ => {
            let dir = PathBuf::from(&parts[0]);
            parts[1..].iter().map(|name| dir.join(name)).collect()
        }
    }
}

pub(crate) fn map_multi_select_dialog_error(err_code: u32) -> Result<Vec<PathBuf>, String> {
    if err_code == 0 {
        Ok(Vec::new())
    } else if err_code == FNERR_BUFFERTOOSMALL_CODE {
        Err("Đã chọn quá nhiều tệp cùng lúc; vui lòng chọn ít tệp hơn mỗi lượt.".into())
    } else {
        Err(format!(
            "Win32 GetOpenFileNameW failed (CommDlgExtendedError=0x{err_code:04X})"
        ))
    }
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

fn pick_save_file_dialog(
    filter_spec: &str,
    title: &str,
    default_ext: &str,
    default_filename: &str,
) -> Result<Option<PathBuf>, String> {
    let filter_wide = encode_utf16_units(filter_spec);
    let title_wide = encode_utf16_units(title);
    let def_ext_wide = encode_utf16_units(default_ext);
    let mut file_buf = prepare_prefilled_wide_buffer(default_filename);

    let mut ofn = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter_wide.as_ptr(),
        nFilterIndex: 1,
        lpstrFile: file_buf.as_mut_ptr(),
        nMaxFile: file_buf.len() as u32,
        lpstrTitle: title_wide.as_ptr(),
        lpstrDefExt: def_ext_wide.as_ptr(),
        Flags: OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT | OFN_NOCHANGEDIR,
        ..Default::default()
    };

    // SAFETY: All wide string pointers remain valid across the synchronous modal call,
    // `file_buf` has `nMaxFile` UTF-16 capacity, and `lStructSize` matches `OPENFILENAMEW`.
    let accepted = unsafe { GetSaveFileNameW(&mut ofn) };
    if accepted != FALSE {
        return Ok(decode_selected_wide_path(&file_buf));
    }

    // SAFETY: `CommDlgExtendedError` reads thread-local dialog status with no pointer arguments.
    let err_code = unsafe { CommDlgExtendedError() };
    if err_code == 0 {
        Ok(None)
    } else {
        Err(format!(
            "Win32 GetSaveFileNameW failed (CommDlgExtendedError=0x{err_code:04X})"
        ))
    }
}

pub fn pick_pdf_file_dialog() -> Result<Option<PathBuf>, String> {
    pick_open_file_dialog(PDF_FILTER_SPEC, PICKER_TITLE)
}

pub fn pick_pdf_files_dialog() -> Result<Vec<PathBuf>, String> {
    let filter_wide = encode_utf16_units(PDF_FILTER_SPEC);
    let title_wide = encode_utf16_units(MULTI_PDF_PICKER_TITLE);
    let mut file_buf = vec![0u16; MAX_WIN32_MULTI_PATH_UTF16];

    let mut ofn = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter_wide.as_ptr(),
        nFilterIndex: 1,
        lpstrFile: file_buf.as_mut_ptr(),
        nMaxFile: file_buf.len() as u32,
        lpstrTitle: title_wide.as_ptr(),
        Flags: OFN_EXPLORER
            | OFN_ALLOWMULTISELECT
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR,
        ..Default::default()
    };

    // SAFETY: All wide string pointers remain valid and unmoved across the synchronous modal call,
    // `file_buf` is mutable with `nMaxFile` matching its UTF-16 element length (>= 65_536), and
    // `lStructSize` equals the exact size of `OPENFILENAMEW`.
    let accepted = unsafe { GetOpenFileNameW(&mut ofn) };
    if accepted != FALSE {
        return Ok(parse_multi_select_wide_buffer(&file_buf));
    }

    // SAFETY: `CommDlgExtendedError` inspects thread-local common dialog status with no pointers.
    let err_code = unsafe { CommDlgExtendedError() };
    map_multi_select_dialog_error(err_code)
}

pub fn pick_image_file_dialog() -> Result<Option<PathBuf>, String> {
    pick_open_file_dialog(IMAGE_FILTER_SPEC, IMAGE_PICKER_TITLE)
}

pub fn pick_zip_open_dialog() -> Result<Option<PathBuf>, String> {
    pick_open_file_dialog(ZIP_FILTER_SPEC, ZIP_OPEN_TITLE)
}

pub fn pick_zip_save_dialog(default_filename: &str) -> Result<Option<PathBuf>, String> {
    pick_save_file_dialog(ZIP_FILTER_SPEC, ZIP_SAVE_TITLE, ZIP_DEF_EXT, default_filename)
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

    #[test]
    fn encodes_zip_filter_and_sanitizes_prefilled_save_filename() {
        let units = encode_utf16_units(ZIP_FILTER_SPEC);
        assert!(units.ends_with(&[0, 0]));
        let nul_count = units.iter().filter(|&&u| u == 0).count();
        assert_eq!(nul_count, 3);
        assert!(ZIP_FILTER_SPEC.contains("*.zip"));

        let buf = prepare_prefilled_wide_buffer(r" ../ash:sync_2026?.zip ");
        assert_eq!(
            decode_selected_wide_path(&buf),
            Some(PathBuf::from("..ashsync_2026.zip"))
        );
    }

    #[test]
    fn parses_multi_select_wide_buffer_for_zero_one_many_and_overflow() {
        assert!(parse_multi_select_wide_buffer(&[0, 0, 0]).is_empty());
        assert!(parse_multi_select_wide_buffer(&[]).is_empty());

        let single = encode_utf16_units("D:\\Thư viện\\Miller 9e.pdf\0\0");
        assert_eq!(
            parse_multi_select_wide_buffer(&single),
            vec![PathBuf::from(r"D:\Thư viện\Miller 9e.pdf")]
        );

        let multi = encode_utf16_units(
            "D:\\Thư viện\\Gây mê\0Miller 9e.pdf\0Barash 8e.pdf\0Morgan Mikhail.pdf\0\0",
        );
        assert_eq!(
            parse_multi_select_wide_buffer(&multi),
            vec![
                PathBuf::from(r"D:\Thư viện\Gây mê\Miller 9e.pdf"),
                PathBuf::from(r"D:\Thư viện\Gây mê\Barash 8e.pdf"),
                PathBuf::from(r"D:\Thư viện\Gây mê\Morgan Mikhail.pdf"),
            ]
        );

        assert_eq!(map_multi_select_dialog_error(0).unwrap(), Vec::<PathBuf>::new());
        let overflow_err = map_multi_select_dialog_error(FNERR_BUFFERTOOSMALL_CODE).unwrap_err();
        assert!(overflow_err.contains("quá nhiều tệp"));
        let other_err = map_multi_select_dialog_error(0x0002).unwrap_err();
        assert!(other_err.contains("0x0002"));

        // Drive root directory + multiple files + trailing junk after \0\0
        let root_multi = encode_utf16_units("C:\\\0a.pdf\0b 🩺.pdf\0\0ignored.pdf\0\0");
        assert_eq!(
            parse_multi_select_wide_buffer(&root_multi),
            vec![
                PathBuf::from(r"C:\a.pdf"),
                PathBuf::from(r"C:\b 🩺.pdf"),
            ]
        );

        // Single path without trailing NUL terminator
        let no_nul = encode_utf16_units(r"D:\Thư viện\Single File.pdf");
        assert_eq!(
            parse_multi_select_wide_buffer(&no_nul),
            vec![PathBuf::from(r"D:\Thư viện\Single File.pdf")]
        );
    }
}
