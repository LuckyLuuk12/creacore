//! This device's long-term identity: a Noise (X25519) key pair, made once and
//! kept in the app's private config folder. Other devices trust this public
//! key after pairing; nothing else identifies a device.

use std::path::Path;

use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult, AtPath};

pub struct Identity {
    pub private: [u8; 32],
    pub public: [u8; 32],
}

impl Identity {
    /// Loads the key pair from `dir/identity.key`, or makes and saves one.
    pub fn load_or_create(dir: &Path) -> AppResult<Self> {
        let file = dir.join("identity.key");
        // Only a missing file means "none yet": another key would undo every pairing.
        match super::config::read_patiently(&file) {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                let mut lines = text.lines();
                if let (Some(private), Some(public)) = (lines.next().and_then(from_hex), lines.next().and_then(from_hex)) {
                    return Ok(Self { private, public });
                }
                log::error!("the device key is damaged; a new one is made and other devices have to be paired again");
                let _ = std::fs::rename(&file, dir.join("identity.damaged"));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error).at(&file),
        }
        let identity = Self::generate()?;
        std::fs::create_dir_all(dir)?;
        write_private(&file, &format!("{}\n{}\n", to_hex(&identity.private), to_hex(&identity.public)))?;
        Ok(identity)
    }

    /// A new key pair, not saved.
    pub fn generate() -> AppResult<Self> {
        let keypair = snow::Builder::new(super::channel::NOISE_CONNECT.parse().expect("noise parameters"))
            .generate_keypair()
            .map_err(|e| AppError::Internal(format!("cannot make a device key: {e}")))?;
        Ok(Self {
            private: keypair.private.as_slice().try_into().map_err(|_| AppError::Internal("bad key length".into()))?,
            public: keypair.public.as_slice().try_into().map_err(|_| AppError::Internal("bad key length".into()))?,
        })
    }

    pub fn id(&self) -> String {
        device_id(&self.public)
    }
}

/// A short, stable name for a public key: the first 8 bytes of its SHA-256.
pub fn device_id(public: &[u8]) -> String {
    to_hex(&Sha256::digest(public)[..8])
}

pub fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn from_hex<const N: usize>(text: &str) -> Option<[u8; N]> {
    let text = text.trim();
    if text.len() != N * 2 {
        return None;
    }
    let mut out = [0u8; N];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(text.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

/// Writes a file only this user can read (on Unix; Windows profile folders already are).
pub(crate) fn write_private(file: &Path, contents: &str) -> AppResult<()> {
    use std::io::Write;
    // Written whole before it gets its name, so a crash leaves no half key.
    let temp = file.with_extension("new");
    let _ = std::fs::remove_file(&temp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut f = options.open(&temp)?;
    f.write_all(contents.as_bytes())?;
    f.sync_all()?;
    drop(f);
    crate::storage::atomic::replace(&temp, file)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_same_identity() {
        let dir = tempfile::tempdir().unwrap();
        let a = Identity::load_or_create(dir.path()).unwrap();
        let b = Identity::load_or_create(dir.path()).unwrap();
        assert_eq!(a.public, b.public);
        assert_eq!(a.private, b.private);
        assert_eq!(a.id().len(), 16);
    }

    #[test]
    fn hex_round_trip() {
        let bytes = [0u8, 1, 0xab, 0xff];
        assert_eq!(from_hex::<4>(&to_hex(&bytes)), Some(bytes));
        assert_eq!(from_hex::<4>("zz"), None);
    }
}
