//! Sync settings kept by the native side (not the webview's settings), since
//! they decide what other devices may do: whether the network is on, the
//! shared folders, and each paired device with the access it has here.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

/// The default port; another one is used when it is taken.
pub const DEFAULT_PORT: u16 = 47821;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    /// What other devices see; unique.
    pub name: String,
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub id: String,
    pub name: String,
    /// Hex of its long-term public key: the only thing that identifies it.
    pub public_key: String,
    #[serde(default)]
    pub platform: String,
    /// Where it was last reachable (`ip:port`), to reconnect.
    #[serde(default)]
    pub addresses: Vec<String>,
    /// It may list and read the shared folders of this device.
    pub allow_read: bool,
    /// It may change files in the shared folders of this device.
    pub allow_write: bool,
    /// Text copied on either device is sent to the other (each side decides for itself).
    #[serde(default)]
    pub clipboard: bool,
    /// It may keep a backup of its photos here without asking each time.
    #[serde(default)]
    pub allow_backup: bool,
    pub paired_at: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetConfig {
    /// Off by default: nothing listens and nothing connects until turned on.
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub device_name: String,
    #[serde(default)]
    pub shares: Vec<Share>,
    #[serde(default)]
    pub peers: Vec<Peer>,
    /// Where files from other devices go; the Downloads folder when not chosen.
    #[serde(default)]
    pub receive_folder: Option<String>,
    /// The file is there but could not be read: saving would replace it, with every pairing in it.
    #[serde(skip)]
    unreadable: bool,
}

fn default_port() -> u16 {
    DEFAULT_PORT
}

/// Reads a file, trying again for a moment: a virus scanner or a backup may hold it.
pub(super) fn read_patiently(file: &Path) -> std::io::Result<Vec<u8>> {
    let mut tries = 0;
    loop {
        match std::fs::read(file) {
            Err(error) if tries < 5 && error.kind() != ErrorKind::NotFound => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(20 * tries));
            }
            result => return result,
        }
    }
}

impl NetConfig {
    fn file(dir: &Path) -> PathBuf {
        dir.join("sync.json")
    }

    pub fn load(dir: &Path) -> Self {
        let file = Self::file(dir);
        let bytes = match read_patiently(&file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Self::first_run(),
            Err(error) => {
                log::error!("sync.json cannot be read ({error}); sync stays off until CreaCore starts again");
                return Self { unreadable: true, ..Self::first_run() };
            }
        };
        serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            // The next save replaces the file, and with it every pairing: keep what was there.
            log::error!("sync.json cannot be read ({error}); it is kept as sync.damaged.json");
            let unreadable = std::fs::rename(&file, dir.join("sync.damaged.json")).is_err();
            Self { unreadable, ..Self::first_run() }
        })
    }

    /// Phones share their internal storage from the start (still with no
    /// device allowed in); computers share nothing until a folder is added.
    fn first_run() -> Self {
        let shares = if cfg!(target_os = "android") {
            vec![Share { name: "Internal storage".into(), path: "/storage/emulated/0".into() }]
        } else {
            Vec::new()
        };
        Self { enabled: false, port: DEFAULT_PORT, device_name: String::new(), shares, peers: Vec::new(), receive_folder: None, unreadable: false }
    }

    pub fn save(&self, dir: &Path) -> AppResult<()> {
        if self.unreadable {
            return Err(AppError::Command("the sync settings could not be read when CreaCore started, so nothing is changed; start CreaCore again".into()));
        }
        std::fs::create_dir_all(dir)?;
        let bytes = serde_json::to_vec_pretty(self).map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(crate::storage::atomic::write_atomic(&Self::file(dir), &bytes)?)
    }

    /// Why these are not the settings that were saved.
    pub fn problem(&self) -> Option<String> {
        self.unreadable.then(|| "its settings could not be read; start CreaCore again".into())
    }

    pub fn peer(&self, id: &str) -> Option<&Peer> {
        self.peers.iter().find(|p| p.id == id)
    }

    pub fn peer_mut(&mut self, id: &str) -> Option<&mut Peer> {
        self.peers.iter_mut().find(|p| p.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_that_cannot_be_read_are_not_replaced() {
        let dir = tempfile::tempdir().unwrap();
        // The first start: nothing there, and saving works.
        NetConfig::load(dir.path()).save(dir.path()).unwrap();
        assert!(NetConfig::load(dir.path()).save(dir.path()).is_ok());
        // A folder in its place stands for a file that cannot be read.
        let file = NetConfig::file(dir.path());
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        let config = NetConfig::load(dir.path());
        assert!(!config.enabled && config.save(dir.path()).is_err());
        // Damaged: kept under another name, and a new one is made.
        std::fs::remove_dir(&file).unwrap();
        std::fs::write(&file, "{").unwrap();
        NetConfig::load(dir.path()).save(dir.path()).unwrap();
        assert_eq!(std::fs::read(dir.path().join("sync.damaged.json")).unwrap(), b"{");
    }
}
