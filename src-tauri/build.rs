use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=TAURI_ANDROID_PROJECT_PATH");
    tauri_build::build();

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let manifest_dir = PathBuf::from(
            std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"),
        );
        let src_dll = manifest_dir.join("vendor/pdfium/win-x64/pdfium.dll");
        println!("cargo:rerun-if-changed={}", src_dll.display());

        if src_dll.is_file()
            && let Some(out_dir) = std::env::var_os("OUT_DIR")
            && let Some(profile_dir) = PathBuf::from(out_dir).ancestors().nth(3)
        {
            let dst_dll = profile_dir.join("pdfium.dll");
            let needs_copy = match (std::fs::metadata(&src_dll), std::fs::metadata(&dst_dll)) {
                (Ok(s), Ok(d)) => s.len() != d.len(),
                (Ok(_), Err(_)) => true,
                _ => false,
            };
            if needs_copy {
                let _ = std::fs::copy(&src_dll, &dst_dll);
            }
        }
    }
}
