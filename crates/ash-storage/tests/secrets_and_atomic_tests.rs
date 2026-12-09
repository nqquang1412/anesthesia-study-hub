use ash_storage::atomic::{atomic_write_bytes, validate_sha256_hex, write_svg_blob};
use ash_storage::secrets::{delete_sealed_secret, validate_secret_alias, DPAPI_ENVELOPE_PREFIX};
use ash_storage::{resolve_windows_data_root, StorageError};
use sha2::{Digest, Sha256};

#[cfg(windows)]
#[test]
fn dpapi_round_trip_seals_and_unseals_with_entropy_and_rejects_tampering() {
    use ash_storage::secrets::{dpapi_seal, dpapi_unseal};
    let secret = br#"{"refresh_token":"tok_abc_123","scope":"drive.file"}"#;
    let entropy = b"ash-rs:secret:oauth_v1";
    let envelope = dpapi_seal(secret, entropy).unwrap();
    assert!(envelope.starts_with(DPAPI_ENVELOPE_PREFIX));
    assert!(!envelope.contains("tok_abc_123"));

    let unsealed = dpapi_unseal(&envelope, entropy).unwrap();
    assert_eq!(unsealed, secret);
    assert!(matches!(
        dpapi_unseal(&envelope, b"wrong-entropy").unwrap_err(),
        StorageError::SecretUnsealFailed(_)
    ));

    let mut tampered = envelope.into_bytes();
    let last = tampered.len() - 2;
    tampered[last] = if tampered[last] == b'A' { b'B' } else { b'A' };
    let tampered_str = String::from_utf8(tampered).unwrap();
    assert!(matches!(
        dpapi_unseal(&tampered_str, entropy).unwrap_err(),
        StorageError::SecretUnsealFailed(_)
    ));
}

#[test]
fn secret_file_store_round_trip_and_rejects_bad_aliases() {
    for bad in ["", "../escape", "UPPER", "a/b", "a\\b", "-leading", "space name"] {
        assert!(matches!(
            validate_secret_alias(bad).unwrap_err(),
            StorageError::InvalidSecretAlias(_)
        ));
    }
    assert_eq!(
        validate_secret_alias("google_oauth_token-v1").unwrap(),
        "google_oauth_token-v1"
    );

    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    #[cfg(windows)]
    {
        use ash_storage::secrets::{read_sealed_secret, write_sealed_secret};
        let path = write_sealed_secret(&layout, "google_oauth_token", b"secret-payload").unwrap();
        assert!(path.starts_with(&layout.secrets_dir));
        let raw_on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(raw_on_disk.starts_with(DPAPI_ENVELOPE_PREFIX));
        assert_eq!(
            read_sealed_secret(&layout, "google_oauth_token").unwrap(),
            b"secret-payload"
        );
        delete_sealed_secret(&layout, "google_oauth_token").unwrap();
        assert!(!path.exists());
    }
    let _ = (layout, delete_sealed_secret, DPAPI_ENVELOPE_PREFIX);
}

#[test]
fn atomic_write_and_svg_blob_store_verify_sha256_and_reject_symlinks() {
    let tmp = tempfile::tempdir().unwrap();
    let layout = resolve_windows_data_root(tmp.path()).unwrap();
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"></svg>"#;
    let digest: String = Sha256::digest(svg)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();

    assert!(matches!(
        validate_sha256_hex("ABCD").unwrap_err(),
        StorageError::InvalidSha256(_)
    ));
    assert!(matches!(
        write_svg_blob(&layout, &"0".repeat(64), svg).unwrap_err(),
        StorageError::DigestMismatch { .. }
    ));

    let p1 = write_svg_blob(&layout, &digest, svg).unwrap();
    let p2 = write_svg_blob(&layout, &digest, svg).unwrap();
    assert_eq!(p1, p2);
    assert_eq!(std::fs::read(&p1).unwrap(), svg);

    let dest = layout.tmp_dir.join("atomic_test.bin");
    atomic_write_bytes(&dest, b"v1").unwrap();
    atomic_write_bytes(&dest, b"v2").unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"v2");

    #[cfg(windows)]
    {
        let real_dir = tmp.path().join("real_dir");
        std::fs::create_dir_all(&real_dir).unwrap();
        let junction_dir = layout.tmp_dir.join("junction_dir");
        if std::os::windows::fs::symlink_dir(&real_dir, &junction_dir).is_err() {
            let status = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(&junction_dir)
                .arg(&real_dir)
                .status()
                .unwrap();
            assert!(status.success());
        }
        let err = atomic_write_bytes(&junction_dir.join("blocked.bin"), b"data").unwrap_err();
        assert!(matches!(err, StorageError::SymlinkDetected(_)));
    }
}
