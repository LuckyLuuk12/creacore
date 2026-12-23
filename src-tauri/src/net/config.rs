//! Sync settings kept by the native side (not the webview's settings), since
//! they decide what other devices may do: whether the network is on, the
//! shared folders, and each paired device with the access it has here.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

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
}

fn default_port() -> u16 {
    DEFAULT_PORT
}

impl NetConfig {
    fn file(dir: &Path) -> PathBuf {
        dir.join("sync.json")
    }

    pub fn load(dir: &Path) -> Self {
        let file = Self::file(dir);
        let Ok(bytes) = std::fs::read(&file) else { return Self::first_run() };
        serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            // The next save replaces the file, and with it every pairing: keep what was there.
            log::error!("sync.json cannot be read ({error}); it is kept as sync.damaged.json");
            let _ = std::fs::rename(&file, dir.join("sync.damaged.json"));
            Self::first_run()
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
        Self { enabled: false, port: DEFAULT_PORT, device_name: String::new(), shares, peers: Vec::new(), receive_folder: None }
    }

    pub fn save(&self, dir: &Path) -> AppResult<()> {
        std::fs::create_dir_all(dir)?;
        let bytes = serde_json::to_vec_pretty(self).map_err(|e| crate::error::AppError::Internal(e.to_string()))?;
        Ok(crate::storage::atomic::write_atomic(&Self::file(dir), &bytes)?)
    }

    pub fn peer(&self, id: &str) -> Option<&Peer> {
        self.peers.iter().find(|p| p.id == id)
    }

    pub fn peer_mut(&mut self, id: &str) -> Option<&mut Peer> {
        self.peers.iter_mut().find(|p| p.id == id)
    }
}
