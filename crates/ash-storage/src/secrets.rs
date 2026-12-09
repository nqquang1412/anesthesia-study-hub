use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use crate::{StorageError, StorageLayout, check_existing_not_symlink};

pub const DPAPI_ENVELOPE_PREFIX: &str = "ash-dpapi-v1:";

pub fn validate_secret_alias(alias: &str) -> Result<&str, StorageError> {
    let bytes = alias.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return Err(StorageError::InvalidSecretAlias(alias.to_string()));
    }
    let first_ok = matches!(bytes[0], b'a'..=b'z' | b'0'..=b'9');
    let rest_ok = bytes[1..]
        .iter()
        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'));
    if first_ok && rest_ok {
        Ok(alias)
    } else {
        Err(StorageError::InvalidSecretAlias(alias.to_string()))
    }
}

fn secret_path(layout: &StorageLayout, alias: &str) -> PathBuf {
    layout.secrets_dir.join(format!("{alias}.dpapi"))
}

#[cfg(windows)]
fn secret_entropy(alias: &str) -> String {
    format!("ash-rs:dpapi-v1:{alias}")
}

#[cfg(windows)]
mod win_dpapi {
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };

    use super::DPAPI_ENVELOPE_PREFIX;
    use crate::StorageError;

    struct LocalAllocGuard(*mut u8);

    impl Drop for LocalAllocGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    LocalFree(self.0.cast());
                }
            }
        }
    }

    fn make_input_blob(bytes: &[u8]) -> Result<CRYPT_INTEGER_BLOB, u32> {
        let len = u32::try_from(bytes.len()).map_err(|_| 0u32)?;
        Ok(CRYPT_INTEGER_BLOB {
            cbData: len,
            pbData: if bytes.is_empty() {
                std::ptr::null_mut()
            } else {
                bytes.as_ptr().cast_mut()
            },
        })
    }

    pub fn seal(plaintext: &[u8], entropy: &[u8]) -> Result<String, StorageError> {
        let in_blob = make_input_blob(plaintext)
            .map_err(|_| StorageError::SecretSealFailed("plaintext exceeds u32::MAX".into()))?;
        let entropy_blob = make_input_blob(entropy)
            .map_err(|_| StorageError::SecretSealFailed("entropy exceeds u32::MAX".into()))?;
        let entropy_ptr = if entropy.is_empty() {
            std::ptr::null()
        } else {
            &entropy_blob as *const CRYPT_INTEGER_BLOB
        };

        let mut out_blob = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                std::ptr::null(),
                entropy_ptr,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        let _guard = LocalAllocGuard(out_blob.pbData);

        if ok == 0 {
            return Err(StorageError::SecretSealFailed(format!(
                "CryptProtectData failed: {}",
                std::io::Error::last_os_error()
            )));
        }
        if out_blob.cbData > 0 && out_blob.pbData.is_null() {
            return Err(StorageError::SecretSealFailed(
                "CryptProtectData returned null output buffer".into(),
            ));
        }

        let sealed_bytes = if out_blob.cbData == 0 {
            &[][..]
        } else {
            unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }
        };
        Ok(format!(
            "{DPAPI_ENVELOPE_PREFIX}{}",
            STANDARD.encode(sealed_bytes)
        ))
    }

    pub fn unseal(envelope: &str, entropy: &[u8]) -> Result<Vec<u8>, StorageError> {
        let encoded = envelope.strip_prefix(DPAPI_ENVELOPE_PREFIX).ok_or_else(|| {
            StorageError::SecretUnsealFailed("missing dpapi envelope prefix".into())
        })?;
        let ciphertext = STANDARD
            .decode(encoded)
            .map_err(|e| StorageError::SecretUnsealFailed(format!("invalid base64 payload: {e}")))?;

        let in_blob = make_input_blob(&ciphertext)
            .map_err(|_| StorageError::SecretUnsealFailed("ciphertext exceeds u32::MAX".into()))?;
        let entropy_blob = make_input_blob(entropy)
            .map_err(|_| StorageError::SecretUnsealFailed("entropy exceeds u32::MAX".into()))?;
        let entropy_ptr = if entropy.is_empty() {
            std::ptr::null()
        } else {
            &entropy_blob as *const CRYPT_INTEGER_BLOB
        };

        let mut out_blob = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                entropy_ptr,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        let _guard = LocalAllocGuard(out_blob.pbData);

        if ok == 0 {
            return Err(StorageError::SecretUnsealFailed(format!(
                "CryptUnprotectData failed: {}",
                std::io::Error::last_os_error()
            )));
        }
        if out_blob.cbData > 0 && out_blob.pbData.is_null() {
            return Err(StorageError::SecretUnsealFailed(
                "CryptUnprotectData returned null output buffer".into(),
            ));
        }

        let plaintext = if out_blob.cbData == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) }.to_vec()
        };
        Ok(plaintext)
    }
}

#[cfg(windows)]
pub fn dpapi_seal(plaintext: &[u8], entropy: &[u8]) -> Result<String, StorageError> {
    win_dpapi::seal(plaintext, entropy)
}

#[cfg(windows)]
pub fn dpapi_unseal(envelope: &str, entropy: &[u8]) -> Result<Vec<u8>, StorageError> {
    win_dpapi::unseal(envelope, entropy)
}

#[cfg(windows)]
pub fn write_sealed_secret(
    layout: &StorageLayout,
    alias: &str,
    plaintext: &[u8],
) -> Result<PathBuf, StorageError> {
    let alias = validate_secret_alias(alias)?;
    check_existing_not_symlink(&layout.secrets_dir, true)?;
    let entropy = secret_entropy(alias);
    let envelope = dpapi_seal(plaintext, entropy.as_bytes())?;
    let dest = secret_path(layout, alias);
    crate::atomic::atomic_write_bytes(&dest, envelope.as_bytes())?;
    Ok(dest)
}

#[cfg(windows)]
pub fn read_sealed_secret(layout: &StorageLayout, alias: &str) -> Result<Vec<u8>, StorageError> {
    let alias = validate_secret_alias(alias)?;
    check_existing_not_symlink(&layout.secrets_dir, true)?;
    let path = secret_path(layout, alias);
    check_existing_not_symlink(&path, false)?;
    let envelope = fs::read_to_string(&path)?;
    let entropy = secret_entropy(alias);
    dpapi_unseal(&envelope, entropy.as_bytes())
}

pub fn delete_sealed_secret(layout: &StorageLayout, alias: &str) -> Result<(), StorageError> {
    let alias = validate_secret_alias(alias)?;
    check_existing_not_symlink(&layout.secrets_dir, true)?;
    let path = secret_path(layout, alias);
    check_existing_not_symlink(&path, false)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(StorageError::Io(err)),
    }
}
