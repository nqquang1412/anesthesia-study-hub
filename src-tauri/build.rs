use std::collections::BTreeMap;
use std::path::PathBuf;

#[cfg(feature = "private-qa-qbank")]
#[path = "src/qbank_pin.rs"]
mod qbank_pin;

#[cfg(feature = "private-qa-qbank")]
fn stage_qbank(manifest: &std::path::Path) {
    use qbank_pin::{PRIVATE_LEN, PRIVATE_SHA256};
    use sha2::{Digest, Sha256};
    use std::fmt::Write as _;
    use std::io::Read;

    for name in ["CI", "GITHUB_ACTIONS", "ASH_PRIVATE_QBANK_ZIP"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    assert!(
        std::env::var_os("CI").is_none() && std::env::var_os("GITHUB_ACTIONS").is_none(),
        "Private packages may not be built in CI"
    );
    let root = manifest.parent().unwrap().canonicalize().unwrap();
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
        .canonicalize()
        .unwrap();
    assert!(
        out.starts_with(root.join("target").join("private-qa-qbank")),
        "Expected isolated private QA target"
    );
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("windows") => {}
        Ok("android") => {
            let project = manifest.join("gen/android/app/build.gradle.kts");
            println!("cargo:rerun-if-changed={}", project.display());
            let gradle = std::fs::read_to_string(project).unwrap();
            assert!(
                gradle
                    .lines()
                    .any(|s| s.trim() == r#"applicationId = "app.anesthesiastudyhub.rs.w4qa""#),
                "Only the isolated QA package is permitted"
            );
        }
        _ => panic!("Expected an isolated Windows or Android QA build"),
    }

    let path =
        PathBuf::from(std::env::var_os("ASH_PRIVATE_QBANK_ZIP").expect("Missing private QA input"));
    assert!(
        path.is_absolute() && !path.is_symlink(),
        "Expected an external file"
    );
    let path = path.canonicalize().expect("Private QA input not found");
    assert!(
        !path.starts_with(root),
        "Keep the private ZIP outside the checkout"
    );
    println!("cargo:rerun-if-changed={}", path.display());
    let file = std::fs::File::open(path).expect("Cannot open private QA input");
    let meta = file.metadata().unwrap();
    assert!(
        meta.is_file() && meta.len() == PRIVATE_LEN as u64,
        "Wrong private QA input size"
    );
    let mut data = Vec::with_capacity(PRIVATE_LEN);
    file.take(PRIVATE_LEN as u64 + 1)
        .read_to_end(&mut data)
        .unwrap();
    let mut digest = String::with_capacity(64);
    for byte in Sha256::digest(&data) {
        write!(&mut digest, "{byte:02x}").unwrap();
    }
    assert!(
        data.len() == PRIVATE_LEN && digest == PRIVATE_SHA256,
        "Wrong private QA digest"
    );
    // Embed this verified snapshot, not a second read of the external path.
    std::fs::write(out.join("private-qbank.bin"), data).unwrap();
}

fn main() {
    println!("cargo:rerun-if-env-changed=TAURI_ANDROID_PROJECT_PATH");
    tauri_build::build();

    let manifest_dir =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));

    #[cfg(feature = "private-qa-qbank")]
    stage_qbank(&manifest_dir);

    let env_local = manifest_dir.join("../.env.local");
    println!("cargo:rerun-if-changed={}", env_local.display());
    println!("cargo:rerun-if-env-changed=ASH_GOOGLE_DESKTOP_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=ASH_GOOGLE_DESKTOP_CLIENT_SECRET");
    println!("cargo:rerun-if-env-changed=ASH_GOOGLE_DRIVE_FOLDER_NAME");

    let mut env_map = BTreeMap::new();
    if !cfg!(feature = "private-qa-qbank")
        && let Ok(content) = std::fs::read_to_string(&env_local)
    {
        for raw_line in content.lines() {
            let line = raw_line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                let key = k.trim();
                let mut val = v.trim();
                if ((val.starts_with('"') && val.ends_with('"'))
                    || (val.starts_with('\'') && val.ends_with('\'')))
                    && val.len() >= 2
                {
                    val = &val[1..val.len() - 1];
                }
                if !key.is_empty() {
                    env_map.insert(key.to_string(), val.to_string());
                }
            }
        }
    }

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    for key in [
        "ASH_GOOGLE_DESKTOP_CLIENT_ID",
        "ASH_GOOGLE_DESKTOP_CLIENT_SECRET",
    ] {
        let val = if cfg!(feature = "private-qa-qbank")
            || (target_os == "android" && key == "ASH_GOOGLE_DESKTOP_CLIENT_SECRET")
        {
            String::new()
        } else {
            std::env::var(key)
                .ok()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| env_map.get(key).cloned())
                .unwrap_or_default()
                .replace(['\r', '\n'], "")
        };
        println!("cargo:rustc-env={key}={val}");
    }

    let folder_name = std::env::var("ASH_GOOGLE_DRIVE_FOLDER_NAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| env_map.get("ASH_GOOGLE_DRIVE_FOLDER_NAME").cloned())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "AnesthesiaStudyHub".to_string())
        .replace(['\r', '\n'], "");
    println!("cargo:rustc-env=ASH_GOOGLE_DRIVE_FOLDER_NAME={folder_name}");

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let src_dll = manifest_dir.join("vendor/pdfium/win-x64/pdfium.dll");
        println!("cargo:rerun-if-changed={}", src_dll.display());

        if src_dll.is_file()
            && let Some(out_dir) = std::env::var_os("OUT_DIR")
            // Cargo may use either build/<pkg>-<hash>/out or
            // build/<pkg>/<hash>/out. Find the profile, not a fixed depth.
            && let Some(profile_dir) = PathBuf::from(out_dir)
                .ancestors()
                .find(|p| p.file_name().is_some_and(|name| name == "build"))
                .and_then(std::path::Path::parent)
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
