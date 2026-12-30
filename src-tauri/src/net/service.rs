//! The network service behind device sync (docs/decisions/0043).
//!
//! Safety rules this file keeps:
//! - Off until turned on. While off nothing listens and nothing dials.
//! - Every connection is Noise-encrypted and mutually authenticated. A device
//!   whose key is not paired is dropped right after the handshake, before it
//!   can send a single request.
//! - Pairing needs a one-time invitation (secret in the QR code or copied
//!   code, valid for 5 minutes, used once) AND the user's approval on both
//!   devices, with a matching six-digit code.
//! - A paired device can only call the methods in `handle_request`, each
//!   checked against the access the user gave it, on the shared folders only
//!   (`fs_api`). Nothing runs programs or reaches other app commands.
//! - Files it sends (`transfer`) need this user's yes, and go only into the
//!   folder chosen here. Clipboard text is taken only when turned on here.
//! - Failed handshakes are counted per address; too many in a minute and
//!   that address is ignored for a while.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::JoinHandle;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Semaphore};

use super::channel::{self, Mode, Transport};
use super::config::{NetConfig, Peer};
use super::fs_api;
use super::identity::{device_id, from_hex, to_hex, Identity};
use super::transfer::{self, Incoming, Offered};
use super::webrtc;
use crate::error::{AppError, AppResult, AtPath};
use crate::util::Locked;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const DIAL_TIMEOUT: Duration = Duration::from_secs(4);
const IDLE_TIMEOUT: Duration = Duration::from_secs(90);
const PING_EVERY: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(180);
const INVITE_LIFETIME: Duration = Duration::from_secs(300);
const RECONNECT_EVERY: Duration = Duration::from_secs(20);
const MAX_HANDSHAKES: usize = 16;
/// Requests one device can have running here at once.
const MAX_REQUESTS: usize = 8;
const MAX_FAILURES: usize = 10;
const FAILURE_WINDOW: Duration = Duration::from_secs(60);
const INVITE_PREFIX: &str = "creacore-pair:";

pub const CHANGED_EVENT: &str = "net://changed";
pub const PROMPT_EVENT: &str = "net://prompt";
pub const PAIRING_EVENT: &str = "net://pairing";
pub const TRANSFER_EVENT: &str = "net://transfer";
pub const RECEIVED_EVENT: &str = "net://received";
pub const CLIPBOARD_EVENT: &str = "net://clipboard";
/// The longest text the shared clipboard passes on.
const MAX_CLIPBOARD: usize = 1024 * 1024;

/// Sends an event to the app's windows (or a test).
pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// Messages between two connected devices.
#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "t", rename_all = "camelCase")]
enum Wire {
    Hello { name: String, platform: String, port: Option<u16>, addresses: Vec<String> },
    Paired { accepted: bool },
    /// What the sender lets the receiver do.
    Access { read: bool, write: bool, shares: Vec<String> },
    Req { id: u64, m: String, p: Value },
    Res { id: u64, ok: bool, #[serde(default)] v: Value, #[serde(default)] e: String },
    Ping,
}

/// The user's answer to a pairing or access request.
#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub accept: bool,
    pub allow_read: bool,
    pub allow_write: bool,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAccess {
    pub read: bool,
    pub write: bool,
    pub shares: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
struct InviteCode {
    v: u8,
    id: String,
    name: String,
    /// The inviting device's public key (hex): the scanning device accepts no other.
    k: String,
    a: Vec<String>,
    p: u16,
    /// The one-time secret (hex).
    s: String,
    /// The WebRTC certificate's SHA-256 (hex), for the web version; absent when
    /// this device cannot take WebRTC connections.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    f: Option<String>,
}

struct Invite {
    secret: [u8; 32],
    expires: Instant,
    expires_at: u64,
    failures: u32,
}

struct Conn {
    peer_id: String,
    /// The device that dialed: when two connections meet, the one dialed by the
    /// device with the smaller id stays, on both sides.
    dialer: String,
    out: mpsc::Sender<Vec<u8>>,
    /// Requests from the other device handled at once; more wait (and stop the reading).
    busy: Arc<Semaphore>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>,
    remote: Mutex<RemoteAccess>,
    tasks: Mutex<Vec<JoinHandle<()>>>,
    closed: AtomicBool,
}

impl Conn {
    /// Keeps the tasks of this connection, or stops them when it was closed
    /// before they could be handed over. Says whether it is still open.
    fn run(&self, started: impl IntoIterator<Item = JoinHandle<()>>) -> bool {
        let mut tasks = self.tasks.locked();
        tasks.extend(started);
        let open = !self.closed.load(Ordering::SeqCst);
        if !open {
            for task in tasks.drain(..) {
                task.abort();
            }
        }
        open
    }

    fn close(&self) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        for task in self.tasks.locked().drain(..) {
            task.abort();
        }
        for (_, waiter) in self.pending.locked().drain() {
            let _ = waiter.send(Err("the device disconnected".into()));
        }
    }
}

struct ListenerState {
    port: u16,
    task: JoinHandle<()>,
    /// Connections from the web version (WebRTC on the same port, UDP).
    webrtc: Option<JoinHandle<()>>,
}

/// Either half of a connection, TCP or a browser's data channel.
type Reader = Box<dyn AsyncRead + Unpin + Send>;
type Writer = Box<dyn AsyncWrite + Unpin + Send>;

fn halves<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(stream: S) -> (Reader, Writer) {
    let (read, write) = tokio::io::split(stream);
    (Box::new(read), Box::new(write))
}

/// An accepted offer. Whose it is can be read while a piece is being written.
struct Arriving {
    peer_id: String,
    files: Arc<Mutex<Incoming>>,
}

struct Inner {
    dir: PathBuf,
    /// CreaCore's own folders: never reachable by other devices (`fs_api::Scope`).
    protected: Vec<PathBuf>,
    identity: Identity,
    /// Why sync cannot be used until CreaCore starts again; then `identity` is not the real one.
    problem: Option<String>,
    /// For connections from browsers; `None` if it could not be made.
    webrtc_cert: Option<str0m::config::DtlsCert>,
    config: Mutex<NetConfig>,
    saving: Mutex<()>,
    emit: Emit,
    listener: Mutex<Option<ListenerState>>,
    reconnect: Mutex<Option<JoinHandle<()>>>,
    conns: Mutex<HashMap<String, Arc<Conn>>>,
    invite: Mutex<Option<Invite>>,
    prompts: Mutex<HashMap<u64, oneshot::Sender<Answer>>>,
    /// Peers with an access request waiting, so one device cannot pile them up.
    asking: Mutex<HashMap<String, Instant>>,
    next_id: AtomicU64,
    failures: Mutex<HashMap<IpAddr, Vec<Instant>>>,
    handshakes: Arc<Semaphore>,
    /// Downloads and Pictures of this system.
    folders: Mutex<(PathBuf, PathBuf)>,
    /// Accepted offers that are still arriving, by their id.
    incoming: Mutex<HashMap<u64, Arriving>>,
    starting: tokio::sync::Mutex<()>,
    /// Ids of the sends running here; taking one out stops it.
    sending: Mutex<HashSet<u64>>,
}

#[derive(Clone)]
pub struct NetService {
    inner: Arc<Inner>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PeerStatus {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub connected: bool,
    pub allow_read: bool,
    pub allow_write: bool,
    pub clipboard: bool,
    pub allow_backup: bool,
    /// What it lets this device do (while connected).
    pub remote: RemoteAccess,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetStatus {
    pub enabled: bool,
    pub listening: bool,
    pub device_id: String,
    pub device_name: String,
    pub platform: String,
    pub port: Option<u16>,
    /// Whether the web version can connect (WebRTC is listening).
    pub web: bool,
    pub addresses: Vec<String>,
    pub shares: Vec<super::config::Share>,
    pub peers: Vec<PeerStatus>,
    pub invite_expires_at: Option<u64>,
    /// Where files other devices send go.
    pub receive_folder: String,
}

/// What became of a send.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SendResult {
    pub accepted: bool,
    pub sent: usize,
    /// Backups only: files it had already.
    pub already: usize,
    pub failed: Vec<String>,
    pub cancelled: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InviteInfo {
    pub code: String,
    pub expires_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn random32() -> [u8; 32] {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("system randomness");
    bytes
}

fn default_name() -> String {
    if cfg!(target_os = "android") {
        return "Android device".into();
    }
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "CreaCore device".into())
}

/// This device's addresses others can dial: IPv4 on the local network, no loopback.
pub fn local_addresses() -> Vec<String> {
    let mut out: Vec<String> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.ip() {
            IpAddr::V4(v4) if !v4.is_link_local() => Some(v4.to_string()),
            _ => None,
        })
        .collect();
    out.sort();
    out.dedup();
    // Last, for another CreaCore on this same machine.
    out.push("127.0.0.1".into());
    out
}

fn encode(wire: &Wire) -> Vec<u8> {
    serde_json::to_vec(wire).expect("serializable message")
}

fn decode(bytes: &[u8]) -> AppResult<Wire> {
    serde_json::from_slice(bytes).map_err(|_| AppError::Command("malformed message from the other device".into()))
}

fn str_param<'a>(p: &'a Value, key: &str) -> AppResult<&'a str> {
    p.get(key).and_then(Value::as_str).ok_or_else(|| AppError::InvalidArgument(format!("missing {key}")))
}

impl NetService {
    /// CreaCore's own folders, which nobody else gets to see.
    pub fn protected(&self) -> Vec<PathBuf> {
        self.inner.protected.clone()
    }

    /// Loads the identity and settings from `dir` (the app's private config folder).
    /// `protected`: CreaCore's own folders (config, data, cache, logs), which
    /// no shared folder exposes.
    pub fn new(dir: PathBuf, protected: &[PathBuf], emit: Emit) -> AppResult<Self> {
        // Sync is off for most people: a file that cannot be read must not keep the app from starting.
        let (identity, mut problem) = match Identity::load_or_create(&dir) {
            Ok(identity) => (identity, None),
            Err(error) => {
                log::error!("the device key cannot be read, sync stays off: {error}");
                (Identity::generate()?, Some(format!("the device key cannot be read ({error}); start CreaCore again")))
            }
        };
        let webrtc_cert = webrtc::load_or_create_cert(&dir).ok();
        let mut config = NetConfig::load(&dir);
        problem = problem.or_else(|| config.problem());
        if config.device_name.trim().is_empty() {
            config.device_name = default_name();
        }
        Ok(Self {
            inner: Arc::new(Inner {
                protected: protected.iter().chain(std::iter::once(&dir)).map(|p| fs_api::protect(p)).collect(),
                dir,
                identity,
                problem,
                webrtc_cert,
                config: Mutex::new(config),
                saving: Mutex::new(()),
                emit,
                listener: Mutex::new(None),
                reconnect: Mutex::new(None),
                conns: Mutex::new(HashMap::new()),
                invite: Mutex::new(None),
                prompts: Mutex::new(HashMap::new()),
                asking: Mutex::new(HashMap::new()),
                next_id: AtomicU64::new(1),
                failures: Mutex::new(HashMap::new()),
                folders: Mutex::new((std::env::temp_dir(), std::env::temp_dir())),
                incoming: Mutex::new(HashMap::new()),
                starting: tokio::sync::Mutex::new(()),
                sending: Mutex::new(HashSet::new()),
                handshakes: Arc::new(Semaphore::new(MAX_HANDSHAKES)),
            }),
        })
    }

    #[cfg(test)]
    pub(crate) fn peer_key(&self, id: &str) -> Option<[u8; 32]> {
        self.inner.config.locked().peer(id).and_then(|p| from_hex(&p.public_key))
    }

    pub fn device_id(&self) -> String {
        self.inner.identity.id()
    }

    fn changed(&self) {
        (self.inner.emit)(CHANGED_EVENT, Value::Null);
    }

    /// Changes the settings once they are saved: what the person is told did
    /// not work is not in use either. Written without holding the settings,
    /// which the connections need; one at a time, so that no change gets lost.
    /// All changes go through here or `take_away`.
    fn change<T>(&self, change: impl FnOnce(&mut NetConfig) -> AppResult<T>) -> AppResult<T> {
        let _saving = self.inner.saving.locked();
        let mut config = self.inner.config.locked().clone();
        let result = change(&mut config)?;
        config.save(&self.inner.dir)?;
        *self.inner.config.locked() = config;
        Ok(result)
    }

    /// As `change`, for what others may no longer do: that ends at once, even when it cannot be saved.
    fn take_away(&self, change: impl FnOnce(&mut NetConfig)) -> AppResult<()> {
        let _saving = self.inner.saving.locked();
        let config = {
            let mut config = self.inner.config.locked();
            change(&mut config);
            config.clone()
        };
        config.save(&self.inner.dir)
    }

    fn usable(&self) -> AppResult<()> {
        match &self.inner.problem {
            Some(problem) => Err(AppError::Command(format!("sync is not available: {problem}"))),
            None => Ok(()),
        }
    }

    pub fn status(&self) -> NetStatus {
        let config = self.inner.config.locked().clone();
        let conns = self.inner.conns.locked();
        let listener = self.inner.listener.locked();
        let invite = self.inner.invite.locked();
        NetStatus {
            enabled: config.enabled,
            listening: listener.is_some(),
            device_id: self.device_id(),
            device_name: config.device_name.clone(),
            platform: std::env::consts::OS.into(),
            port: listener.as_ref().map(|l| l.port),
            receive_folder: self.receive_folder(&config).to_string_lossy().into_owned(),
            web: listener.as_ref().is_some_and(|l| l.webrtc.is_some()),
            addresses: if config.enabled { local_addresses() } else { Vec::new() },
            shares: config.shares.clone(),
            peers: config
                .peers
                .iter()
                .map(|p| {
                    let conn = conns.get(&p.id);
                    PeerStatus {
                        id: p.id.clone(),
                        name: p.name.clone(),
                        platform: p.platform.clone(),
                        connected: conn.is_some(),
                        allow_read: p.allow_read,
                        allow_write: p.allow_write,
                        clipboard: p.clipboard,
                        allow_backup: p.allow_backup,
                        remote: conn.map(|c| c.remote.locked().clone()).unwrap_or_default(),
                    }
                })
                .collect(),
            invite_expires_at: invite.as_ref().filter(|i| i.expires > Instant::now()).map(|i| i.expires_at),
        }
    }

    // ---- switching on and off ---------------------------------------------------

    /// Turns the network on (listening and reconnecting) or off (everything closed).
    pub async fn set_enabled(&self, enabled: bool) -> AppResult<()> {
        self.usable()?;
        let saved = if enabled {
            self.change(|config| {
                config.enabled = true;
                Ok(())
            })?;
            self.start().await
        } else {
            let saved = self.take_away(|config| config.enabled = false);
            self.stop();
            saved
        };
        self.changed();
        saved
    }

    /// Starts listening and reconnecting, when turned on (at app start too).
    pub async fn start(&self) -> AppResult<()> {
        // One at a time: two starts would leave a listener that nothing can close.
        let _starting = self.inner.starting.lock().await;
        if !self.inner.config.locked().enabled || self.inner.listener.locked().is_some() {
            return Ok(());
        }
        self.usable()?;
        let port = self.inner.config.locked().port;
        let this = self.clone();
        let listener = tauri::async_runtime::spawn(async move {
            match TcpListener::bind(("0.0.0.0", port)).await {
                Ok(l) => Ok(l),
                Err(_) => TcpListener::bind(("0.0.0.0", 0)).await,
            }
        })
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
        let bound = listener.local_addr()?.port();
        if bound != port {
            this.change(|config| {
                config.port = bound;
                Ok(())
            })?;
        }
        let accept = this.clone();
        let task = tauri::async_runtime::spawn(async move { accept.accept_loop(listener).await });
        let webrtc = self.start_webrtc(bound).await;
        // Turned off in the meantime.
        if !self.inner.config.locked().enabled {
            task.abort();
            if let Some(webrtc) = webrtc {
                webrtc.abort();
            }
            return Ok(());
        }
        *self.inner.listener.locked() = Some(ListenerState { port: bound, task, webrtc });
        let again = self.clone();
        let reconnect = tauri::async_runtime::spawn(async move {
            loop {
                again.reconnect_all().await;
                tokio::time::sleep(RECONNECT_EVERY).await;
            }
        });
        *self.inner.reconnect.locked() = Some(reconnect);
        Ok(())
    }

    /// Listens for the web version on the same port (UDP). Sync works without
    /// it, so a port that is taken only leaves browsers out.
    async fn start_webrtc(&self, port: u16) -> Option<JoinHandle<()>> {
        let cert = self.inner.webrtc_cert.clone()?;
        let socket = tauri::async_runtime::spawn(webrtc::bind(port)).await.ok()?.ok()?;
        let (check, accept) = (self.clone(), self.clone());
        let handlers = webrtc::Handlers {
            allowed: Box::new(move |ip| !check.blocked(ip)),
            stream: Box::new(move |stream, address| {
                let Ok(permit) = accept.inner.handshakes.clone().try_acquire_owned() else { return };
                let this = accept.clone();
                tauri::async_runtime::spawn(async move {
                    if this.accept(stream, address, permit).await.is_err() {
                        this.failed(address.ip());
                    }
                });
            }),
        };
        Some(tauri::async_runtime::spawn(webrtc::serve(socket, cert, handlers)))
    }

    /// Closes everything: listener, connections, invitation and open questions.
    pub fn stop(&self) {
        if let Some(l) = self.inner.listener.locked().take() {
            l.task.abort();
            if let Some(webrtc) = l.webrtc {
                webrtc.abort();
            }
        }
        if let Some(r) = self.inner.reconnect.locked().take() {
            r.abort();
        }
        let conns: Vec<_> = self.inner.conns.locked().drain().map(|(_, c)| c).collect();
        for conn in conns {
            conn.close();
        }
        *self.inner.invite.locked() = None;
        self.inner.prompts.locked().clear();
        self.changed();
    }

    // ---- settings -------------------------------------------------------------

    pub fn set_device_name(&self, name: &str) -> AppResult<()> {
        let name = name.trim();
        if name.is_empty() || name.len() > 64 {
            return Err(AppError::InvalidArgument("enter a name of up to 64 characters".into()));
        }
        self.change(|config| {
            config.device_name = name.into();
            Ok(())
        })?;
        self.changed();
        Ok(())
    }

    pub fn add_share(&self, name: &str, path: &str) -> AppResult<()> {
        let name = name.trim();
        if name.is_empty() || name.len() > 64 || name.contains(['/', '\\', ':']) {
            return Err(AppError::InvalidArgument("enter a name without / \\ or :".into()));
        }
        let real = std::fs::canonicalize(path).map_err(|_| AppError::InvalidArgument("that folder does not exist".into()))?;
        if !real.is_dir() {
            return Err(AppError::InvalidArgument("only folders can be shared".into()));
        }
        if self.inner.protected.iter().any(|p| fs_api::under(&real, p)) {
            return Err(AppError::InvalidArgument("CreaCore's own folders cannot be shared".into()));
        }
        self.change(|config| {
            if config.shares.iter().any(|s| s.name.eq_ignore_ascii_case(name)) {
                return Err(AppError::InvalidArgument("a shared folder has that name already".into()));
            }
            config.shares.push(super::config::Share { name: name.into(), path: path.into() });
            Ok(())
        })?;
        self.broadcast_access();
        self.changed();
        Ok(())
    }

    pub fn remove_share(&self, name: &str) -> AppResult<()> {
        let saved = self.take_away(|config| config.shares.retain(|s| s.name != name));
        self.broadcast_access();
        self.changed();
        saved
    }

    /// Changes what a paired device may do here; takes effect on its next request.
    pub fn set_peer_access(&self, id: &str, allow_read: bool, allow_write: bool) -> AppResult<()> {
        let saved = self.change_peer(id, |peer| {
            peer.allow_read = allow_read || allow_write;
            peer.allow_write = allow_write;
        });
        self.send_access(id);
        self.changed();
        saved
    }

    /// Changes what a device may do. When that cannot be saved, it gets no new rights but still loses the others.
    fn change_peer(&self, id: &str, change: impl Fn(&mut Peer)) -> AppResult<()> {
        self.change(|config| {
            config.peer_mut(id).map(&change).ok_or_else(|| AppError::InvalidArgument("unknown device".into()))
        })
        .inspect_err(|_| {
            let mut config = self.inner.config.locked();
            if let Some(peer) = config.peer_mut(id) {
                let before = peer.clone();
                change(peer);
                peer.allow_read &= before.allow_read;
                peer.allow_write &= before.allow_write;
                peer.clipboard &= before.clipboard;
                peer.allow_backup &= before.allow_backup;
            }
        })
    }

    /// Downloads and Pictures of this system, for received files and photo backups.
    pub fn set_folders(&self, downloads: PathBuf, pictures: PathBuf) {
        *self.inner.folders.locked() = (downloads, pictures);
    }

    fn receive_folder(&self, config: &NetConfig) -> PathBuf {
        config.receive_folder.as_ref().map(PathBuf::from).unwrap_or_else(|| self.inner.folders.locked().0.clone())
    }

    pub fn set_receive_folder(&self, path: Option<String>) -> AppResult<()> {
        if let Some(path) = &path {
            let real = fs_api::protect(std::path::Path::new(path));
            if !real.is_dir() || self.inner.protected.iter().any(|p| fs_api::under(&real, p)) {
                return Err(AppError::InvalidArgument("files cannot be received in that folder".into()));
            }
        }
        self.change(|config| {
            config.receive_folder = path;
            Ok(())
        })?;
        self.changed();
        Ok(())
    }

    pub fn set_peer_options(&self, id: &str, clipboard: bool, allow_backup: bool) -> AppResult<()> {
        let saved = self.change_peer(id, |peer| {
            peer.clipboard = clipboard;
            peer.allow_backup = allow_backup;
        });
        self.changed();
        saved
    }

    // ---- sending -----------------------------------------------------------------

    /// Sends copied text to the connected devices whose shared clipboard is on here.
    /// They only take it when it is on there too.
    pub async fn send_clipboard(&self, text: String) {
        if text.is_empty() || text.len() > MAX_CLIPBOARD {
            return;
        }
        let peers: Vec<String> = self.inner.config.locked().peers.iter().filter(|p| p.clipboard).map(|p| p.id.clone()).collect();
        for id in peers {
            let this = self.clone();
            let text = text.clone();
            tauri::async_runtime::spawn(async move {
                let _ = this.call(&id, "clipboard.set", json!({ "text": text })).await;
            });
        }
    }

    pub fn cancel_send(&self, transfer: u64) {
        self.inner.sending.locked().remove(&transfer);
    }

    /// Offers files to a device and sends those it wants. `transfer` names
    /// the send in `TRANSFER_EVENT` and `cancel_send`.
    pub async fn send_files(&self, peer_id: &str, paths: &[PathBuf], backup: bool, transfer: u64) -> AppResult<SendResult> {
        let mut files = Vec::new();
        for path in paths {
            let meta = tokio::fs::metadata(path).await.at(path)?;
            if !meta.is_file() {
                return Err(AppError::InvalidArgument("only files can be sent, not folders".into()));
            }
            let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
            files.push(Offered { name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), size: meta.len(), modified });
        }
        transfer::check_offer(&files)?;
        self.inner.sending.locked().insert(transfer);
        let result = self.send_offered(peer_id, paths, &files, backup, transfer).await;
        self.inner.sending.locked().remove(&transfer);
        result
    }

    async fn send_offered(&self, peer_id: &str, paths: &[PathBuf], files: &[Offered], backup: bool, transfer: u64) -> AppResult<SendResult> {
        let reply = self.call(peer_id, "send.offer", json!({ "files": files, "backup": backup })).await?;
        let mut result = SendResult { accepted: reply["accepted"].as_bool().unwrap_or(false), sent: 0, already: 0, failed: Vec::new(), cancelled: false };
        if !result.accepted {
            return Ok(result);
        }
        let id = reply["id"].as_u64().ok_or_else(|| AppError::Command("malformed answer from the other device".into()))?;
        let wanted = wanted_files(&reply["wanted"], files.len());
        result.already = files.len() - wanted.len();
        let total: u64 = wanted.iter().map(|i| files[*i].size).sum();
        let mut sent = 0u64;
        for index in wanted {
            match self.send_file(peer_id, id, index, &paths[index], &files[index], transfer, &mut sent, total).await {
                Ok(true) => result.sent += 1,
                Ok(false) => {
                    result.cancelled = true;
                    break;
                }
                Err(e) => {
                    // A lost connection fails the rest too.
                    if !self.inner.conns.locked().contains_key(peer_id) {
                        return Err(e);
                    }
                    result.failed.push(files[index].name.clone());
                }
            }
        }
        let _ = self.call(peer_id, "send.done", json!({ "id": id })).await;
        Ok(result)
    }

    /// False when it was cancelled.
    #[allow(clippy::too_many_arguments, reason = "a step of `send_files`, with its state")]
    async fn send_file(&self, peer_id: &str, id: u64, index: usize, path: &std::path::Path, offered: &Offered, transfer: u64, sent: &mut u64, total: u64) -> AppResult<bool> {
        use tokio::io::AsyncReadExt;
        let mut file = tokio::fs::File::open(path).await?;
        let mut left = offered.size;
        loop {
            if !self.inner.sending.locked().contains(&transfer) {
                return Ok(false);
            }
            let mut piece = vec![0u8; left.min(transfer::PIECE as u64) as usize];
            file.read_exact(&mut piece).await.map_err(|_| AppError::Command("the file changed while it was sent".into()))?;
            left -= piece.len() as u64;
            let data = base64::engine::general_purpose::STANDARD.encode(&piece);
            self.call(peer_id, "send.data", json!({ "id": id, "file": index, "data": data, "last": left == 0 })).await?;
            *sent += piece.len() as u64;
            (self.inner.emit)(TRANSFER_EVENT, json!({ "transfer": transfer, "sent": *sent, "total": total, "file": offered.name }));
            if left == 0 {
                return Ok(true);
            }
        }
    }

    // ---- receiving ---------------------------------------------------------------

    async fn receive_offer(&self, peer: &Peer, p: &Value) -> AppResult<Value> {
        let files: Vec<Offered> = serde_json::from_value(p.get("files").cloned().unwrap_or(Value::Null)).map_err(|_| AppError::InvalidArgument("bad offer".into()))?;
        let total = transfer::check_offer(&files)?;
        let backup = p.get("backup").and_then(Value::as_bool).unwrap_or(false);
        // Forgotten ones make room; a device has two at once at most.
        let has_room = |incoming: &mut HashMap<u64, Arriving>| {
            incoming.retain(|_, i| i.files.try_lock().map_or(true, |i| i.last.elapsed() < transfer::SILENCE));
            if incoming.values().filter(|i| i.peer_id == peer.id).count() < 2 { Ok(()) } else { Err(AppError::Command("other files are still being sent".into())) }
        };
        has_room(&mut self.inner.incoming.locked())?;
        if !(backup && peer.allow_backup) {
            let key = format!("send:{}", peer.id);
            {
                let mut asking = self.inner.asking.locked();
                // One question at a time; after a no, half a minute of rest.
                if asking.get(&key).is_some_and(|t| t.elapsed() < Duration::from_secs(30)) {
                    return Err(AppError::Command("wait a moment before asking again".into()));
                }
                asking.insert(key.clone(), Instant::now() + APPROVAL_TIMEOUT);
            }
            let names: Vec<String> = files.iter().take(5).map(|f| transfer::safe_name(&f.name)).collect();
            let answer = self
                .ask(json!({ "kind": if backup { "backup" } else { "send" }, "peerId": peer.id, "peerName": peer.name, "platform": peer.platform, "names": names, "count": files.len(), "size": total }))
                .await;
            let accepted = answer.is_some_and(|a| a.accept);
            {
                let mut asking = self.inner.asking.locked();
                if accepted { asking.remove(&key) } else { asking.insert(key, Instant::now()) };
            }
            if !accepted {
                return Ok(json!({ "accepted": false }));
            }
            if backup {
                // Only this: other options may have changed while the question was open.
                self.change(|config| {
                    if let Some(p) = config.peer_mut(&peer.id) {
                        p.allow_backup = true;
                    }
                    Ok(())
                })?;
                self.changed();
            }
        }
        let folder = if backup {
            self.inner.folders.locked().1.join("CreaCore Backup").join(transfer::safe_name(&peer.name))
        } else {
            let config = self.inner.config.locked().clone();
            self.receive_folder(&config)
        };
        let incoming = tauri::async_runtime::spawn_blocking(move || Incoming::new(folder, files, backup)).await.map_err(|e| AppError::Internal(e.to_string()))??;
        let wanted = incoming.wanted();
        let id = self.inner.next_id.fetch_add(1, Ordering::SeqCst);
        if !wanted.is_empty() {
            let mut arriving = self.inner.incoming.locked();
            // Others may have come while the question was open.
            has_room(&mut arriving)?;
            arriving.insert(id, Arriving { peer_id: peer.id.clone(), files: Arc::new(Mutex::new(incoming)) });
        }
        Ok(json!({ "accepted": true, "id": id, "wanted": wanted }))
    }

    /// An accepted offer of this device; another device's id says nothing.
    fn incoming_of(&self, peer: &Peer, p: &Value) -> AppResult<(u64, Arc<Mutex<Incoming>>)> {
        let id = p.get("id").and_then(Value::as_u64).ok_or_else(|| AppError::InvalidArgument("missing id".into()))?;
        let found = self.inner.incoming.locked().get(&id).filter(|i| i.peer_id == peer.id).map(|i| i.files.clone());
        found.map(|i| (id, i)).ok_or_else(|| AppError::Command("this transfer is over".into()))
    }

    fn receive_done(&self, peer: &Peer, p: &Value) -> AppResult<Value> {
        let Ok((id, incoming)) = self.incoming_of(peer, p) else { return Ok(Value::Null) };
        self.inner.incoming.locked().remove(&id);
        let incoming = incoming.locked();
        if !incoming.received.is_empty() {
            let paths: Vec<String> = incoming.received.iter().map(|p| p.to_string_lossy().into_owned()).collect();
            (self.inner.emit)(RECEIVED_EVENT, json!({ "peerName": peer.name, "backup": incoming.backup, "paths": paths }));
        }
        Ok(Value::Null)
    }

    pub fn forget_peer(&self, id: &str) -> AppResult<()> {
        let saved = self.take_away(|config| config.peers.retain(|p| p.id != id));
        self.disconnect(id);
        self.inner.incoming.locked().retain(|_, i| i.peer_id != id);
        saved
    }

    pub fn disconnect(&self, id: &str) {
        if let Some(conn) = self.inner.conns.locked().remove(id) {
            conn.close();
        }
        self.changed();
    }

    /// The user's answer to a question from `PROMPT_EVENT`.
    pub fn answer(&self, prompt: u64, answer: Answer) {
        if let Some(waiter) = self.inner.prompts.locked().remove(&prompt) {
            let _ = waiter.send(answer);
        }
    }

    async fn ask(&self, mut payload: Value) -> Option<Answer> {
        let id = self.inner.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.inner.prompts.locked().insert(id, tx);
        payload["id"] = json!(id);
        (self.inner.emit)(PROMPT_EVENT, payload);
        let answer = tokio::time::timeout(APPROVAL_TIMEOUT, rx).await.ok().and_then(Result::ok);
        self.inner.prompts.locked().remove(&id);
        (self.inner.emit)(PROMPT_EVENT, json!({ "id": id, "done": true }));
        answer
    }

    // ---- access messages ----------------------------------------------------------

    fn access_for(&self, peer_id: &str) -> Wire {
        let config = self.inner.config.locked();
        match config.peer(peer_id) {
            Some(p) if p.allow_read || p.allow_write => Wire::Access {
                read: true,
                write: p.allow_write,
                shares: config.shares.iter().map(|s| s.name.clone()).collect(),
            },
            _ => Wire::Access { read: false, write: false, shares: Vec::new() },
        }
    }

    fn send_access(&self, peer_id: &str) {
        let conn = self.inner.conns.locked().get(peer_id).cloned();
        if let Some(conn) = conn {
            let _ = conn.out.try_send(encode(&self.access_for(peer_id)));
        }
    }

    fn broadcast_access(&self) {
        let ids: Vec<String> = self.inner.conns.locked().keys().cloned().collect();
        for id in ids {
            self.send_access(&id);
        }
    }

    // ---- failures and limits ----------------------------------------------------------

    fn blocked(&self, ip: IpAddr) -> bool {
        let mut failures = self.inner.failures.locked();
        // Forget addresses whose failures are all old, so the table stays small.
        failures.retain(|_, list| {
            list.retain(|t| t.elapsed() < FAILURE_WINDOW);
            !list.is_empty()
        });
        failures.get(&ip).is_some_and(|list| list.len() >= MAX_FAILURES)
    }

    fn failed(&self, ip: IpAddr) {
        self.inner.failures.locked().entry(ip).or_default().push(Instant::now());
    }

    // ---- listening ----------------------------------------------------------------

    async fn accept_loop(self, listener: TcpListener) {
        loop {
            let Ok((stream, address)) = listener.accept().await else {
                // Out of sockets or similar: wait instead of spinning.
                tokio::time::sleep(Duration::from_millis(200)).await;
                continue;
            };
            if self.blocked(address.ip()) {
                continue;
            }
            let Ok(permit) = self.inner.handshakes.clone().try_acquire_owned() else { continue };
            let _ = stream.set_nodelay(true);
            let this = self.clone();
            tauri::async_runtime::spawn(async move {
                let result = this.accept(stream, address, permit).await;
                if result.is_err() {
                    this.failed(address.ip());
                }
            });
        }
    }

    /// A new connection: over TCP, or a browser's data channel (`webrtc`).
    async fn accept<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(&self, mut stream: S, address: SocketAddr, permit: tokio::sync::OwnedSemaphorePermit) -> AppResult<()> {
        let private = self.inner.identity.private;
        let established = tokio::time::timeout(HANDSHAKE_TIMEOUT, async {
            let mode = channel::read_mode(&mut stream).await?;
            let psk = if mode == Mode::Pair {
                let invite = self.inner.invite.locked();
                match invite.as_ref().filter(|i| i.expires > Instant::now()) {
                    Some(i) => Some(i.secret),
                    None => return Err(AppError::Command("no pairing invitation is open".into())),
                }
            } else {
                None
            };
            let result = channel::respond(&mut stream, mode, &private, psk.as_ref()).await;
            if mode == Mode::Pair {
                let mut invite = self.inner.invite.locked();
                match &result {
                    // Used once: nobody else can pair with the same invitation. Two handshakes
                    // that ran at the same time: only the first to finish keeps it.
                    Ok(_) if invite.as_ref().map(|i| i.secret) == psk => *invite = None,
                    Ok(_) => return Err(AppError::Command("the invitation was already used".into())),
                    Err(_) => {
                        if let Some(i) = invite.as_mut() {
                            i.failures += 1;
                            if i.failures >= 5 {
                                *invite = None;
                            }
                        }
                    }
                }
            }
            result.map(|e| (mode, e))
        })
        .await
        .map_err(|_| AppError::Command("handshake timed out".into()))??;
        drop(permit);
        let (mode, established) = established;
        let peer_key = to_hex(&established.remote_static);
        match mode {
            Mode::Connect => {
                let known = self.inner.config.locked().peers.iter().any(|p| p.public_key == peer_key);
                if !known {
                    return Err(AppError::Command("unknown device".into()));
                }
                self.run(stream, established, Some(address), false, None).await
            }
            Mode::Pair => self.accept_pairing(stream, established, address).await,
        }
    }

    async fn accept_pairing<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(&self, stream: S, established: channel::Established, address: SocketAddr) -> AppResult<()> {
        let (mut read, mut write) = halves(stream);
        let transport: Transport = Arc::new(Mutex::new(established.transport));
        let hello = self.hello();
        channel::send(&mut write, &transport, &encode(&hello)).await?;
        let Wire::Hello { name, platform, port, .. } = tokio::time::timeout(HANDSHAKE_TIMEOUT, async { decode(&channel::recv(&mut read, &transport).await?) })
            .await
            .map_err(|_| AppError::Command("pairing timed out".into()))??
        else {
            return Err(AppError::Command("unexpected message".into()));
        };
        let peer_id = device_id(&established.remote_static);
        let code = channel::verification_code(&established.hash);
        let name = clean_name(&name);
        let answer = self
            .ask(json!({
                "kind": "pair",
                "peerId": peer_id,
                "peerName": name,
                "platform": clean_platform(&platform),
                "code": code,
            }))
            .await
            .filter(|answer| answer.accept);
        channel::send(&mut write, &transport, &encode(&Wire::Paired { accepted: answer.is_some() })).await?;
        let Some(answer) = answer else { return Ok(()) };
        let addresses = port.map(|p| vec![SocketAddr::new(address.ip(), p).to_string()]).unwrap_or_default();
        self.remember(Peer {
            id: peer_id.clone(),
            name,
            public_key: to_hex(&established.remote_static),
            platform: clean_platform(&platform),
            addresses,
            allow_read: answer.allow_read || answer.allow_write,
            allow_write: answer.allow_write,
            clipboard: false,
            allow_backup: false,
            paired_at: now_ms(),
        })?;
        self.start_session(read, write, transport, peer_id, false).await;
        Ok(())
    }

    pub(crate) fn remember(&self, peer: Peer) -> AppResult<()> {
        self.change(|config| {
            config.peers.retain(|p| p.id != peer.id);
            config.peers.push(peer);
            Ok(())
        })?;
        self.changed();
        Ok(())
    }

    fn hello(&self) -> Wire {
        let config = self.inner.config.locked();
        Wire::Hello {
            name: config.device_name.clone(),
            platform: std::env::consts::OS.into(),
            port: self.inner.listener.locked().as_ref().map(|l| l.port),
            addresses: local_addresses(),
        }
    }

    // ---- inviting and pairing -------------------------------------------------------

    /// Opens a pairing invitation for 5 minutes (replacing an open one).
    pub fn create_invite(&self) -> AppResult<InviteInfo> {
        let port = self
            .inner
            .listener
            .locked()
            .as_ref()
            .map(|l| l.port)
            .ok_or_else(|| AppError::Command("turn on sync first".into()))?;
        let secret = random32();
        let expires_at = now_ms() + INVITE_LIFETIME.as_millis() as u64;
        *self.inner.invite.locked() = Some(Invite { secret, expires: Instant::now() + INVITE_LIFETIME, expires_at, failures: 0 });
        let code = InviteCode {
            v: 1,
            id: self.device_id(),
            name: self.inner.config.locked().device_name.clone(),
            k: to_hex(&self.inner.identity.public),
            a: local_addresses(),
            p: port,
            s: to_hex(&secret),
            f: self.inner.webrtc_cert.as_ref().filter(|_| self.status_web()).map(webrtc::fingerprint),
        };
        let json = serde_json::to_vec(&code).expect("serializable invitation");
        self.changed();
        Ok(InviteInfo { code: format!("{INVITE_PREFIX}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)), expires_at })
    }

    fn status_web(&self) -> bool {
        self.inner.listener.locked().as_ref().is_some_and(|l| l.webrtc.is_some())
    }

    pub fn cancel_invite(&self) {
        *self.inner.invite.locked() = None;
        self.changed();
    }

    /// The device an invitation code comes from, to show before pairing.
    pub fn inspect_invite(code: &str) -> AppResult<(String, String)> {
        let code = parse_invite(code)?;
        Ok((code.id, clean_name(&code.name)))
    }

    /// Pairs with the device that made `code`. Waits for its user's approval.
    /// `allow_read`/`allow_write` are what that device may then do here.
    pub async fn pair(&self, code: &str, allow_read: bool, allow_write: bool) -> AppResult<String> {
        if !self.inner.config.locked().enabled {
            return Err(AppError::Command("turn on sync first".into()));
        }
        self.usable()?;
        let code = parse_invite(code)?;
        let this = self.clone();
        tauri::async_runtime::spawn(async move { this.pair_inner(code, allow_read, allow_write).await })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
    }

    async fn pair_inner(&self, code: InviteCode, allow_read: bool, allow_write: bool) -> AppResult<String> {
        let expected: [u8; 32] = from_hex(&code.k).ok_or_else(|| AppError::InvalidArgument("the code is damaged".into()))?;
        let secret: [u8; 32] = from_hex(&code.s).ok_or_else(|| AppError::InvalidArgument("the code is damaged".into()))?;
        if code.id == self.device_id() {
            return Err(AppError::InvalidArgument("that code is from this device".into()));
        }
        let addresses: Vec<SocketAddr> = code.a.iter().filter_map(|a| a.parse::<IpAddr>().ok()).map(|ip| SocketAddr::new(ip, code.p)).collect();
        let (mut stream, address) = dial_any(&addresses).await?;
        let private = self.inner.identity.private;
        let established = tokio::time::timeout(HANDSHAKE_TIMEOUT, channel::initiate(&mut stream, Mode::Pair, &private, Some(&secret)))
            .await
            .map_err(|_| AppError::Command("the other device did not answer".into()))?
            .map_err(|_| AppError::Command("the invitation is no longer valid (it expired, was used, or was replaced)".into()))?;
        // Only the device that made the invitation: someone in between cannot pose as it.
        if established.remote_static != expected {
            return Err(AppError::Command("the device that answered is not the one that made the invitation".into()));
        }
        let (mut read, mut write) = halves(stream);
        let transport: Transport = Arc::new(Mutex::new(established.transport));
        let hello = self.hello();
        channel::send(&mut write, &transport, &encode(&hello)).await?;
        // A wrong or used secret only shows here: the other device hangs up.
        let invalid = || AppError::Command("the invitation is no longer valid (it expired, was used, or was replaced)".into());
        let hello = tokio::time::timeout(HANDSHAKE_TIMEOUT, channel::recv(&mut read, &transport)).await.map_err(|_| invalid())?.map_err(|_| invalid())?;
        let Wire::Hello { name, platform, port, .. } = decode(&hello)? else {
            return Err(AppError::Command("unexpected message".into()));
        };
        let peer_id = device_id(&established.remote_static);
        (self.inner.emit)(PAIRING_EVENT, json!({ "peerName": clean_name(&name), "code": channel::verification_code(&established.hash) }));
        let reply = tokio::time::timeout(APPROVAL_TIMEOUT, async { decode(&channel::recv(&mut read, &transport).await?) })
            .await
            .map_err(|_| AppError::Command("the other device did not approve in time".into()))??;
        (self.inner.emit)(PAIRING_EVENT, json!({ "done": true }));
        if !matches!(reply, Wire::Paired { accepted: true }) {
            return Err(AppError::Command("the other device declined".into()));
        }
        let mut known: Vec<String> = vec![address.to_string()];
        if let Some(p) = port {
            known.extend(code.a.iter().map(|a| format!("{a}:{p}")));
        }
        known.dedup();
        self.remember(Peer {
            id: peer_id.clone(),
            name: clean_name(&name),
            public_key: to_hex(&established.remote_static),
            platform: clean_platform(&platform),
            addresses: known,
            allow_read: allow_read || allow_write,
            allow_write,
            clipboard: false,
            allow_backup: false,
            paired_at: now_ms(),
        })?;
        self.start_session(read, write, transport, peer_id.clone(), true).await;
        Ok(peer_id)
    }

    // ---- dialing paired devices ---------------------------------------------------------

    /// Paired devices without a connection. Never holds both locks: `start_session` takes them the other way around.
    fn unconnected(&self) -> Vec<Peer> {
        let mut peers = self.inner.config.locked().peers.clone();
        let conns = self.inner.conns.locked();
        peers.retain(|p| !conns.contains_key(&p.id) && !p.addresses.is_empty());
        peers
    }

    async fn reconnect_all(&self) {
        for peer in self.unconnected() {
            let this = self.clone();
            tauri::async_runtime::spawn(async move {
                let _ = this.dial(peer).await;
            });
        }
    }

    /// Connects to a paired device now.
    pub async fn connect(&self, id: &str) -> AppResult<()> {
        let peer = self.inner.config.locked().peer(id).cloned().ok_or_else(|| AppError::InvalidArgument("unknown device".into()))?;
        let this = self.clone();
        tauri::async_runtime::spawn(async move { this.dial(peer).await }).await.map_err(|e| AppError::Internal(e.to_string()))?
    }

    async fn dial(&self, peer: Peer) -> AppResult<()> {
        self.usable()?;
        let expected: [u8; 32] = from_hex(&peer.public_key).ok_or_else(|| AppError::Internal("bad stored key".into()))?;
        let addresses: Vec<SocketAddr> = peer.addresses.iter().filter_map(|a| a.parse().ok()).collect();
        let (mut stream, address) = dial_any(&addresses).await?;
        let private = self.inner.identity.private;
        let established = tokio::time::timeout(HANDSHAKE_TIMEOUT, channel::initiate(&mut stream, Mode::Connect, &private, None))
            .await
            .map_err(|_| AppError::Command("the device did not answer".into()))??;
        if established.remote_static != expected {
            return Err(AppError::Command("a different device answered at that address".into()));
        }
        self.run(stream, established, Some(address), true, Some(peer.id)).await
    }

    // ---- a connected session --------------------------------------------------------------

    /// After a `Connect` handshake: hello both ways, then the session.
    async fn run<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(&self, stream: S, established: channel::Established, address: Option<SocketAddr>, dialed: bool, expected: Option<String>) -> AppResult<()> {
        let (mut read, mut write) = halves(stream);
        let transport: Transport = Arc::new(Mutex::new(established.transport));
        channel::send(&mut write, &transport, &encode(&self.hello())).await?;
        let Wire::Hello { name, port, platform, .. } = tokio::time::timeout(HANDSHAKE_TIMEOUT, async { decode(&channel::recv(&mut read, &transport).await?) })
            .await
            .map_err(|_| AppError::Command("the device did not say hello".into()))??
        else {
            return Err(AppError::Command("unexpected message".into()));
        };
        let peer_id = device_id(&established.remote_static);
        if expected.is_some_and(|e| e != peer_id) {
            return Err(AppError::Command("unexpected device".into()));
        }
        // Keep the device's name and where it listens up to date.
        let _ = self.change(|config| {
            if let Some(peer) = config.peer_mut(&peer_id) {
                peer.name = clean_name(&name);
                peer.platform = clean_platform(&platform);
                if let (Some(addr), Some(p)) = (address, port) {
                    let at = SocketAddr::new(addr.ip(), p).to_string();
                    peer.addresses.retain(|a| a != &at);
                    peer.addresses.insert(0, at);
                    peer.addresses.truncate(6);
                }
            }
            Ok(())
        });
        self.start_session(read, write, transport, peer_id, dialed).await;
        Ok(())
    }

    async fn start_session(
        &self,
        mut read: Reader,
        mut write: Writer,
        transport: Transport,
        peer_id: String,
        dialed: bool,
    ) {
        let (out, mut outgoing) = mpsc::channel::<Vec<u8>>(64);
        let me = self.device_id();
        let conn = Arc::new(Conn {
            peer_id: peer_id.clone(),
            dialer: if dialed { me.clone() } else { peer_id.clone() },
            out,
            busy: Arc::new(Semaphore::new(MAX_REQUESTS)),
            pending: Mutex::new(HashMap::new()),
            remote: Mutex::new(RemoteAccess::default()),
            tasks: Mutex::new(Vec::new()),
            closed: AtomicBool::new(false),
        });
        // Two connections to the same device: both sides keep the one dialed by the smaller id.
        {
            let mut conns = self.inner.conns.locked();
            // Turned off while this connection was being made: it does not start.
            // The same for a device that was forgotten in the meantime.
            let known = self.inner.config.locked().peer(&peer_id).is_some();
            if !known || self.inner.listener.locked().is_none() {
                drop(conns);
                conn.close();
                return;
            }
            let preferred = std::cmp::min(me.clone(), peer_id.clone());
            if let Some(existing) = conns.get(&peer_id) {
                // Dialed again by the same side: it found the old connection dead (a
                // browser tab that was reloaded), so the new one replaces it.
                if existing.dialer != conn.dialer && (existing.dialer == preferred || conn.dialer != preferred) {
                    drop(conns);
                    conn.close();
                    return;
                }
                existing.close();
            }
            conns.insert(peer_id.clone(), conn.clone());
        }
        let writer_transport = transport.clone();
        let writer = tauri::async_runtime::spawn(async move {
            while let Some(message) = outgoing.recv().await {
                if channel::send(&mut write, &writer_transport, &message).await.is_err() {
                    break;
                }
            }
        });
        let pinger_out = conn.out.clone();
        let pinger = tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(PING_EVERY).await;
                if pinger_out.send(encode(&Wire::Ping)).await.is_err() {
                    break;
                }
            }
        });
        let this = self.clone();
        let reader_conn = conn.clone();
        let reader = tauri::async_runtime::spawn(async move {
            loop {
                let message = match tokio::time::timeout(IDLE_TIMEOUT, channel::recv(&mut read, &transport)).await {
                    Ok(Ok(m)) => m,
                    _ => break,
                };
                let Ok(wire) = decode(&message) else { break };
                match wire {
                    Wire::Req { id, m, p } => {
                        let Ok(permit) = reader_conn.busy.clone().acquire_owned().await else { break };
                        let this = this.clone();
                        let conn = reader_conn.clone();
                        tauri::async_runtime::spawn(async move {
                            let _permit = permit;
                            let result = this.handle_request(&conn.peer_id, &m, p).await;
                            let reply = match result {
                                Ok(v) => Wire::Res { id, ok: true, v, e: String::new() },
                                Err(e) => Wire::Res { id, ok: false, v: Value::Null, e: e.to_string() },
                            };
                            let _ = conn.out.send(encode(&reply)).await;
                        });
                    }
                    Wire::Res { id, ok, v, e } => {
                        if let Some(waiter) = reader_conn.pending.locked().remove(&id) {
                            let _ = waiter.send(if ok { Ok(v) } else { Err(e) });
                        }
                    }
                    Wire::Access { read, write, shares } => {
                        *reader_conn.remote.locked() = RemoteAccess { read, write, shares };
                        this.changed();
                    }
                    Wire::Ping => {}
                    Wire::Hello { .. } | Wire::Paired { .. } => break,
                }
            }
            this.ended(&reader_conn);
        });
        if !conn.run([writer, pinger, reader]) {
            return;
        }
        let _ = conn.out.send(encode(&self.access_for(&peer_id))).await;
        self.changed();
    }

    fn ended(&self, conn: &Arc<Conn>) {
        let gone = {
            let mut conns = self.inner.conns.locked();
            if conns.get(&conn.peer_id).is_some_and(|c| Arc::ptr_eq(c, conn)) {
                conns.remove(&conn.peer_id);
            }
            !conns.contains_key(&conn.peer_id)
        };
        conn.close();
        // Unfinished files from it are given up (their parts are deleted), unless
        // the device is connected anew: those may come over the new connection.
        if gone {
            self.inner.incoming.locked().retain(|_, i| i.peer_id != conn.peer_id);
        }
        self.changed();
    }

    // ---- requests -----------------------------------------------------------------------

    /// Calls `method` on a connected device. Only file and access methods exist.
    pub async fn call(&self, peer_id: &str, method: &str, params: Value) -> AppResult<Value> {
        let conn = self
            .inner
            .conns
            .locked()
            .get(peer_id)
            .cloned()
            .ok_or_else(|| AppError::Command("the device is not connected".into()))?;
        let id = self.inner.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        conn.pending.locked().insert(id, tx);
        let message = encode(&Wire::Req { id, m: method.into(), p: params });
        if message.len() > channel::MAX_MESSAGE {
            conn.pending.locked().remove(&id);
            return Err(AppError::InvalidArgument("request too large".into()));
        }
        conn.out.send(message).await.map_err(|_| AppError::Command("the device disconnected".into()))?;
        let timeout = if matches!(method, "access.request" | "send.offer") { APPROVAL_TIMEOUT } else { CALL_TIMEOUT };
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Ok(v))) => Ok(v),
            Ok(Ok(Err(e))) => Err(AppError::Command(e)),
            Ok(Err(_)) => Err(AppError::Command("the device disconnected".into())),
            Err(_) => {
                conn.pending.locked().remove(&id);
                Err(AppError::Command("the device did not answer in time".into()))
            }
        }
    }

    /// A request from a paired device: checked against the access it has now.
    async fn handle_request(&self, peer_id: &str, method: &str, p: Value) -> AppResult<Value> {
        let (peer, shares) = {
            let config = self.inner.config.locked();
            let peer = config.peer(peer_id).cloned().ok_or_else(|| AppError::Command("this device is no longer paired".into()))?;
            (peer, fs_api::Scope { shares: config.shares.clone(), protected: self.inner.protected.clone() })
        };
        let can_read = peer.allow_read || peer.allow_write;
        let need = |ok: bool, what: &str| if ok { Ok(()) } else { Err(AppError::Command(format!("{} has no {what} access here", self_name(&peer)))) };
        let blocking = |f: Box<dyn FnOnce() -> AppResult<Value> + Send>| async move {
            tauri::async_runtime::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?
        };
        match method {
            "fs.shares" => {
                need(can_read, "read")?;
                Ok(json!(shares.shares.iter().map(|s| s.name.clone()).collect::<Vec<_>>()))
            }
            "fs.list" => {
                need(can_read, "read")?;
                let (share, path) = (str_param(&p, "share")?.to_string(), str_param(&p, "path")?.to_string());
                let hidden = p.get("showHidden").and_then(Value::as_bool).unwrap_or(false);
                blocking(Box::new(move || Ok(json!(fs_api::list(&shares, &share, &path, hidden)?)))).await
            }
            "fs.stat" => {
                need(can_read, "read")?;
                let (share, path) = (str_param(&p, "share")?.to_string(), str_param(&p, "path")?.to_string());
                blocking(Box::new(move || Ok(json!(fs_api::stat(&shares, &share, &path)?)))).await
            }
            "fs.read" => {
                need(can_read, "read")?;
                let (share, path) = (str_param(&p, "share")?.to_string(), str_param(&p, "path")?.to_string());
                let offset = p.get("offset").and_then(Value::as_u64).unwrap_or(0);
                let length = p.get("length").and_then(Value::as_u64).unwrap_or(fs_api::MAX_READ);
                blocking(Box::new(move || {
                    let bytes = fs_api::read(&shares, &share, &path, offset, length)?;
                    Ok(json!({ "data": base64::engine::general_purpose::STANDARD.encode(bytes) }))
                }))
                .await
            }
            "fs.write" => {
                need(peer.allow_write, "write")?;
                let (share, path) = (str_param(&p, "share")?.to_string(), str_param(&p, "path")?.to_string());
                let data = base64::engine::general_purpose::STANDARD
                    .decode(str_param(&p, "data")?)
                    .map_err(|_| AppError::InvalidArgument("bad data".into()))?;
                let first = p.get("first").and_then(Value::as_bool).unwrap_or(true);
                let last = p.get("last").and_then(Value::as_bool).unwrap_or(true);
                blocking(Box::new(move || {
                    fs_api::write(&shares, &share, &path, &data, first, last)?;
                    Ok(Value::Null)
                }))
                .await
            }
            "fs.mkdir" => {
                need(peer.allow_write, "write")?;
                let (share, path) = (str_param(&p, "share")?.to_string(), str_param(&p, "path")?.to_string());
                blocking(Box::new(move || fs_api::mkdir(&shares, &share, &path).map(|_| Value::Null))).await
            }
            "fs.rename" => {
                need(peer.allow_write, "write")?;
                let (share, from, to) = (str_param(&p, "share")?.to_string(), str_param(&p, "from")?.to_string(), str_param(&p, "to")?.to_string());
                blocking(Box::new(move || fs_api::rename(&shares, &share, &from, &to).map(|_| Value::Null))).await
            }
            "fs.delete" => {
                need(peer.allow_write, "write")?;
                let share = str_param(&p, "share")?.to_string();
                let paths: Vec<String> = p
                    .get("paths")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                    .unwrap_or_default();
                blocking(Box::new(move || fs_api::delete(&shares, &share, &paths).map(|_| Value::Null))).await
            }
            // Files sent here need this user's yes, not access to the shared folders.
            "send.offer" => self.receive_offer(&peer, &p).await,
            "send.data" => {
                let (_, incoming) = self.incoming_of(&peer, &p)?;
                let index = p.get("file").and_then(Value::as_u64).unwrap_or(u64::MAX) as usize;
                let last = p.get("last").and_then(Value::as_bool).unwrap_or(false);
                let data = base64::engine::general_purpose::STANDARD
                    .decode(str_param(&p, "data")?)
                    .map_err(|_| AppError::InvalidArgument("bad data".into()))?;
                blocking(Box::new(move || incoming.locked().write(index, &data, last).map(|_| Value::Null))).await
            }
            "send.done" => self.receive_done(&peer, &p),
            "clipboard.set" => {
                let text = str_param(&p, "text")?;
                if !peer.clipboard || text.len() > MAX_CLIPBOARD {
                    return Err(AppError::Command("the shared clipboard is off here".into()));
                }
                (self.inner.emit)(CLIPBOARD_EVENT, json!({ "peerName": peer.name, "text": text }));
                Ok(Value::Null)
            }
            "access.request" => self.access_request(&peer, p.get("write").and_then(Value::as_bool).unwrap_or(false)).await,
            _ => Err(AppError::Command(format!("unknown request: {method}"))),
        }
    }

    /// A paired device asks for (more) access: the user decides here.
    async fn access_request(&self, peer: &Peer, write: bool) -> AppResult<Value> {
        if (write && peer.allow_write) || (!write && peer.allow_read) {
            return Ok(json!({ "granted": true }));
        }
        {
            let mut asking = self.inner.asking.locked();
            // One question at a time, and not again within a minute of the last.
            if asking.get(&peer.id).is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
                return Err(AppError::Command("wait a minute before asking again".into()));
            }
            asking.insert(peer.id.clone(), Instant::now() + APPROVAL_TIMEOUT);
        }
        let answer = self
            .ask(json!({ "kind": "access", "peerId": peer.id, "peerName": peer.name, "platform": peer.platform, "write": write }))
            .await;
        self.inner.asking.locked().insert(peer.id.clone(), Instant::now());
        let granted = answer.is_some_and(|a| a.accept);
        if granted {
            self.set_peer_access(&peer.id, true, write || peer.allow_write)?;
        }
        Ok(json!({ "granted": granted }))
    }
}

fn self_name(peer: &Peer) -> String {
    format!("\"{}\"", peer.name)
}

/// Names come from the other device: plain text of reasonable length only.
fn clean_name(name: &str) -> String {
    // No control characters, and no invisible or direction-changing ones that could disguise a name.
    let hidden = |c: &char| matches!(*c as u32, 0x200B..=0x200F | 0x202A..=0x202E | 0x2060..=0x2069 | 0xFEFF);
    let cleaned: String = name.chars().filter(|c| !c.is_control() && !hidden(c)).take(64).collect();
    if cleaned.trim().is_empty() { "Unnamed device".into() } else { cleaned.trim().to_string() }
}

/// The other device's system name ("windows", "android"): a short word, or "unknown".
fn clean_platform(platform: &str) -> String {
    let ok = !platform.is_empty() && platform.len() <= 16 && platform.chars().all(|c| c.is_ascii_alphanumeric());
    if ok { platform.to_string() } else { "unknown".into() }
}

/// Which of `count` offered files the other device asks for, each once.
fn wanted_files(wanted: &Value, count: usize) -> Vec<usize> {
    let asked = wanted.as_array().into_iter().flatten().filter_map(Value::as_u64);
    let mut wanted: Vec<usize> = asked.filter_map(|i| usize::try_from(i).ok()).filter(|i| *i < count).collect();
    wanted.sort_unstable();
    wanted.dedup();
    wanted
}

fn parse_invite(code: &str) -> AppResult<InviteCode> {
    let damaged = || AppError::InvalidArgument("that is not a CreaCore pairing code".into());
    let body = code.trim().strip_prefix(INVITE_PREFIX).ok_or_else(damaged)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body.trim()).map_err(|_| damaged())?;
    let code: InviteCode = serde_json::from_slice(&bytes).map_err(|_| damaged())?;
    if code.v != 1 || code.a.is_empty() || code.a.len() > 16 {
        return Err(damaged());
    }
    Ok(code)
}

async fn dial_any(addresses: &[SocketAddr]) -> AppResult<(TcpStream, SocketAddr)> {
    for address in addresses.iter().take(16) {
        if let Ok(Ok(stream)) = tokio::time::timeout(DIAL_TIMEOUT, TcpStream::connect(address)).await {
            let _ = stream.set_nodelay(true);
            return Ok((stream, *address));
        }
    }
    Err(AppError::Command("cannot reach the device (are both on the same network, with sync turned on?)".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looking_for_unconnected_devices_holds_one_lock_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let service = NetService::new(dir.path().join("net"), &[], Arc::new(|_: &str, _: Value| {})).unwrap();
        // A session that starts holds the connections and then reads the settings.
        let conns = service.inner.conns.locked();
        let looking = std::thread::spawn({
            let service = service.clone();
            move || service.unconnected().len()
        });
        std::thread::sleep(Duration::from_millis(200));
        assert!(service.inner.config.try_lock().is_ok(), "the settings are locked while waiting for the connections");
        drop(conns);
        assert_eq!(looking.join().unwrap(), 0);
    }

    #[test]
    fn a_connection_closed_while_it_starts_runs_nothing() {
        let (out, _outgoing) = mpsc::channel(1);
        let conn = Conn {
            peer_id: "a".into(),
            dialer: "a".into(),
            out,
            busy: Arc::new(Semaphore::new(1)),
            pending: Mutex::new(HashMap::new()),
            remote: Mutex::new(RemoteAccess::default()),
            tasks: Mutex::new(Vec::new()),
            closed: AtomicBool::new(false),
        };
        let task = || {
            let alive = Arc::new(());
            let held = Arc::downgrade(&alive);
            let handle = tauri::async_runtime::spawn(async move {
                let _alive = alive;
                std::future::pending::<()>().await;
            });
            (handle, held)
        };
        let ends = |held: std::sync::Weak<()>| (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(10));
            held.upgrade().is_none()
        });
        let (first, first_alive) = task();
        assert!(conn.run([first]));
        assert!(first_alive.upgrade().is_some());
        conn.close();
        assert!(ends(first_alive));
        let (late, late_alive) = task();
        assert!(!conn.run([late]));
        assert!(ends(late_alive), "a task of a closed connection keeps running");
    }

    #[test]
    fn an_unreadable_key_keeps_sync_off_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let net = dir.path().join("net");
        // A folder in its place stands for a file that cannot be read.
        std::fs::create_dir_all(net.join("identity.key")).unwrap();
        let service = NetService::new(net.clone(), &[], Arc::new(|_: &str, _: Value| {})).unwrap();
        let error = tauri::async_runtime::block_on(service.set_enabled(true)).unwrap_err();
        assert!(error.to_string().contains("device key"), "{error}");
        assert!(!service.status().enabled && net.join("identity.key").is_dir());
    }

    #[test]
    fn one_access_question_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let service = NetService::new(dir.path().join("net"), &[], Arc::new(|_: &str, _: Value| {})).unwrap();
        let peer: Peer = serde_json::from_value(json!({ "id": "a", "name": "A", "publicKey": "", "addresses": [], "allowRead": false, "allowWrite": false, "pairedAt": 0 })).unwrap();
        tauri::async_runtime::block_on(async {
            let first = tokio::spawn({
                let (service, peer) = (service.clone(), peer.clone());
                async move { service.access_request(&peer, false).await }
            });
            while service.inner.prompts.locked().is_empty() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            // More than the minute of rest ahead: as long as the question may stay open.
            assert!(service.inner.asking.locked()["a"] > Instant::now() + Duration::from_secs(60));
            assert!(service.access_request(&peer, false).await.is_err());
            let question = *service.inner.prompts.locked().keys().next().unwrap();
            service.answer(question, Answer { accept: false, allow_read: false, allow_write: false });
            assert_eq!(first.await.unwrap().unwrap(), json!({ "granted": false }));
            assert!(service.inner.asking.locked()["a"] <= Instant::now());
        });
    }

    #[test]
    fn a_file_is_sent_once_however_often_it_is_asked_for() {
        assert_eq!(wanted_files(&json!([1, 1, 0, 1, 7, -1, "0", 1]), 2), [0, 1]);
        assert!(wanted_files(&Value::Null, 2).is_empty());
    }
}
