//! Các lệnh Tauri quản lý giao diện cửa sổ và thanh hệ thống (Windows & Android).

const BASE_WINDOW_TITLE: &str = "Anesthesia Study Hub";
const MAX_WINDOW_TITLE_CONTEXT_CHARS: usize = 80;

fn parse_window_theme(theme: &str) -> Result<tauri::Theme, String> {
    match theme {
        "light" => Ok(tauri::Theme::Light),
        "dark" => Ok(tauri::Theme::Dark),
        _ => Err("invalid theme".into()),
    }
}

const fn is_bidi_or_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{FEFF}'
    )
}

fn sanitize_window_title_context(raw: &str) -> String {
    let mut collapsed = String::new();
    let mut prev_space = true;
    for ch in raw.chars() {
        if matches!(ch, '\r' | '\n' | '\t' | '\u{000B}' | '\u{000C}' | '\u{2028}' | '\u{2029}')
            || ch.is_whitespace()
        {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
            continue;
        }
        if ch.is_control() || is_bidi_or_format_char(ch) {
            continue;
        }
        collapsed.push(ch);
        prev_space = false;
    }
    let trimmed = collapsed.trim_end();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut chars = trimmed.chars();
    let prefix: String = chars.by_ref().take(MAX_WINDOW_TITLE_CONTEXT_CHARS).collect();
    if chars.next().is_some() {
        let shortened: String = prefix
            .chars()
            .take(MAX_WINDOW_TITLE_CONTEXT_CHARS - 1)
            .collect();
        format!("{}…", shortened.trim_end())
    } else {
        prefix
    }
}

pub(crate) fn format_window_title(context: Option<&str>) -> String {
    let Some(raw) = context else {
        return BASE_WINDOW_TITLE.to_string();
    };
    let prefix = sanitize_window_title_context(raw);
    if prefix.is_empty() || prefix.eq_ignore_ascii_case(BASE_WINDOW_TITLE) {
        return BASE_WINDOW_TITLE.to_string();
    }
    format!("{prefix} — {BASE_WINDOW_TITLE}")
}

#[tauri::command]
pub async fn set_system_bar_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    let parsed = parse_window_theme(&theme)?;
    #[cfg(windows)]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_theme(Some(parsed))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = parsed;
        ash_android_bridge::set_system_bar_theme(&app, &theme)
            .await
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub async fn set_window_title(webview: tauri::Webview, title: Option<String>) -> Result<(), String> {
    let formatted = format_window_title(title.as_deref());
    #[cfg(windows)]
    {
        use tauri::Manager;
        if webview.label() == "main"
            && let Some(window) = webview.app_handle().get_webview_window("main")
        {
            window
                .set_title(&formatted)
                .map_err(|_| "không thể cập nhật tiêu đề cửa sổ".to_string())?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (webview, formatted);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_window_theme_accepts_only_light_and_dark() {
        assert_eq!(parse_window_theme("light"), Ok(tauri::Theme::Light));
        assert_eq!(parse_window_theme("dark"), Ok(tauri::Theme::Dark));
        assert!(parse_window_theme("system").is_err());
        assert!(parse_window_theme("").is_err());
    }

    #[test]
    fn format_window_title_strips_controls_bidi_caps_length_and_matches_single_instance() {
        assert_eq!(format_window_title(None), "Anesthesia Study Hub");
        assert_eq!(format_window_title(Some("")), "Anesthesia Study Hub");
        assert_eq!(format_window_title(Some("   \t\r\n  ")), "Anesthesia Study Hub");
        assert_eq!(
            format_window_title(Some("anesthesia study hub")),
            "Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("Gây mê Hồi sức — Chương 1")),
            "Gây mê Hồi sức — Chương 1 — Anesthesia Study Hub"
        );

        // Loại ký tự điều khiển và Bidi (Trojan Source / LRO / RLO / isolates).
        assert_eq!(
            format_window_title(Some("\0\u{0007}\u{001b}Miller\r\n\tAnesthesia\u{007f}\u{0085}")),
            "Miller Anesthesia — Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("\u{202E}fdp.exe\u{202C}\u{2066}\u{2069}\u{200E}\u{200F}\u{061C}\u{FEFF}")),
            "fdp.exe — Anesthesia Study Hub"
        );
        assert_eq!(
            format_window_title(Some("\u{202E}\u{202C}\u{2066}\u{0000}\u{001F}")),
            "Anesthesia Study Hub"
        );

        // Giới hạn độ dài phần ngữ cảnh tối đa 80 ký tự kèm dấu ba chấm.
        let long_name = "Chương ".to_string() + &"A".repeat(120);
        let formatted = format_window_title(Some(&long_name));
        let prefix = formatted
            .strip_suffix(" — Anesthesia Study Hub")
            .expect("must keep base suffix");
        assert_eq!(prefix.chars().count(), MAX_WINDOW_TITLE_CONTEXT_CHARS);
        assert!(prefix.ends_with('…'));

        #[cfg(windows)]
        {
            assert!(crate::platform::win_single_instance::matches_app_window_title(
                &formatted,
                BASE_WINDOW_TITLE
            ));
            assert!(crate::platform::win_single_instance::matches_app_window_title(
                &format_window_title(None),
                BASE_WINDOW_TITLE
            ));
        }
    }
}
