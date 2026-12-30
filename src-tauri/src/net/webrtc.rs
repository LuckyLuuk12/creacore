//! Lets the web version of CreaCore reach this device with no server in between
//! (docs/decisions/0044). A browser cannot open TCP connections, but it can
//! open a WebRTC data channel. This listens for those on the sync port (UDP),
//! the way "WebRTC direct" works: this side is ICE-lite with a fixed
//! certificate, so a browser that has this device's addresses, port and
//! certificate fingerprint (from the pairing invitation) can build the whole
//! connection by itself.
//!
//! The data channel is only a pipe: what travels through it is the same Noise
//! handshake and encrypted messages as over TCP, handed to the same code
//! (`NetService::accept`). WebRTC's own encryption (DTLS) is not relied on for
//! anything, so the browser's certificate is not checked here.

use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use str0m::channel::ChannelId;
use str0m::config::{DtlsCert, Fingerprint};
use str0m::ice::StunMessage;
use str0m::net::{DatagramRecv, Protocol, Receive};
use str0m::{Candidate, Event, IceConnectionState, IceCreds, Input, Output, Rtc, RtcConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};
use tokio::net::UdpSocket;
use tokio::sync::{mpsc, Notify};

use super::identity::{from_hex, to_hex};
use crate::error::{AppError, AppResult};

/// Browsers start their ICE username with this, so other traffic is ignored.
pub const UFRAG_PREFIX: &str = "cc1";
/// Connections at once, including ones still being set up.
const MAX_PEERS: usize = 32;
/// A connection that has not opened its data channel by then is dropped.
const OPEN_TIMEOUT: Duration = Duration::from_secs(15);
/// Bytes from a browser not yet read by the service; past this the connection is dropped.
const MAX_INBOX: usize = 32 * 1024 * 1024;
/// Bytes waiting to be sent to a browser before the service is slowed down.
const MAX_PENDING: usize = 4 * 1024 * 1024;
/// Bytes queued in the data channel itself.
const HIGH_WATER: usize = 1024 * 1024;
const CHUNK: usize = 16 * 1024;

/// Called for each new browser: `allowed` before any work is done for it,
/// `stream` once its data channel is open.
pub struct Handlers {
    pub allowed: Box<dyn Fn(IpAddr) -> bool + Send + Sync>,
    pub stream: Box<dyn Fn(DuplexStream, SocketAddr) + Send + Sync>,
}

/// This device's WebRTC certificate, kept like the device key so the
/// fingerprint in pairing invitations stays valid.
pub fn load_or_create_cert(dir: &Path) -> AppResult<DtlsCert> {
    let file = dir.join("webrtc.cert");
    if let Ok(text) = std::fs::read_to_string(&file) {
        let mut lines = text.lines();
        if let (Some(cert), Some(key)) = (lines.next().and_then(hex_vec), lines.next().and_then(hex_vec)) {
            return Ok(DtlsCert { certificate: cert, private_key: key });
        }
    }
    let cert = str0m::crypto::from_feature_flags()
        .dtls_provider
        .generate_certificate()
        .ok_or_else(|| AppError::Internal("cannot make a WebRTC certificate".into()))?;
    std::fs::create_dir_all(dir)?;
    super::identity::write_private(&file, &format!("{}\n{}\n", to_hex(&cert.certificate), to_hex(&cert.private_key)))?;
    Ok(cert)
}

fn hex_vec(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.is_empty() || !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len() / 2).map(|i| from_hex::<1>(text.get(i * 2..i * 2 + 2)?).map(|b| b[0])).collect()
}

/// The certificate's SHA-256 (hex), which browsers check during the connection.
pub fn fingerprint(cert: &DtlsCert) -> String {
    to_hex(&Sha256::digest(&cert.certificate))
}

/// Whether a browser's ICE username is one of ours: the prefix, then letters and digits.
fn valid_ufrag(ufrag: &str) -> bool {
    ufrag.starts_with(UFRAG_PREFIX) && (20..=64).contains(&ufrag.len()) && ufrag.chars().all(|c| c.is_ascii_alphanumeric())
}

struct Peer {
    rtc: Rtc,
    source: SocketAddr,
    created: Instant,
    channel: Option<ChannelId>,
    /// From the browser, to the service.
    inbox: Option<mpsc::UnboundedSender<Vec<u8>>>,
    inbox_bytes: Arc<AtomicUsize>,
    /// From the service, to the browser.
    outbox: Option<mpsc::Receiver<Vec<u8>>>,
    pending: VecDeque<Vec<u8>>,
    pending_bytes: usize,
    /// The service closed its side: close once everything is sent.
    finishing: bool,
}

impl Peer {
    fn new(cert: &DtlsCert, local: SocketAddr, local_ufrag: &str, remote_ufrag: &str, source: SocketAddr) -> AppResult<Self> {
        let now = Instant::now();
        // The password is the username: the browser chose both, and the
        // connection's safety comes from the Noise handshake inside it.
        let mut rtc = RtcConfig::new()
            .set_ice_lite(true)
            .set_dtls_cert(cert.clone())
            .set_local_ice_credentials(IceCreds { ufrag: local_ufrag.into(), pass: local_ufrag.into() })
            .set_fingerprint_verification(false)
            .build(now);
        let candidate = Candidate::host(local, "udp").map_err(|e| AppError::Internal(e.to_string()))?;
        rtc.add_local_candidate(candidate);
        let mut api = rtc.direct_api();
        api.set_ice_controlling(false);
        api.set_remote_ice_credentials(IceCreds { ufrag: remote_ufrag.into(), pass: remote_ufrag.into() });
        api.set_remote_fingerprint(Fingerprint { hash_func: "sha-256".into(), bytes: vec![0; 32] });
        api.start_dtls(false).map_err(|e| AppError::Internal(e.to_string()))?;
        api.start_sctp(false);
        Ok(Self {
            rtc,
            source,
            created: now,
            channel: None,
            inbox: None,
            inbox_bytes: Arc::new(AtomicUsize::new(0)),
            outbox: None,
            pending: VecDeque::new(),
            pending_bytes: 0,
            finishing: false,
        })
    }

    /// Opens the pipe to the service for this browser's data channel.
    fn open(&mut self, id: ChannelId, notify: &Arc<Notify>, handlers: &Handlers) {
        self.channel = Some(id);
        let (app, bridge) = tokio::io::duplex(256 * 1024);
        let (mut from_app, mut to_app) = tokio::io::split(bridge);
        let (inbox, mut inbox_rx) = mpsc::unbounded_channel::<Vec<u8>>();
        let (outbox_tx, outbox) = mpsc::channel::<Vec<u8>>(16);
        let counter = self.inbox_bytes.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(chunk) = inbox_rx.recv().await {
                counter.fetch_sub(chunk.len(), Ordering::SeqCst);
                if to_app.write_all(&chunk).await.is_err() {
                    break;
                }
            }
            let _ = to_app.shutdown().await;
        });
        let wake = notify.clone();
        tauri::async_runtime::spawn(async move {
            let mut buf = vec![0u8; CHUNK];
            loop {
                match from_app.read(&mut buf).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if outbox_tx.send(buf[..n].to_vec()).await.is_err() {
                            break;
                        }
                        wake.notify_one();
                    }
                }
            }
            drop(outbox_tx);
            wake.notify_one();
        });
        self.inbox = Some(inbox);
        self.outbox = Some(outbox);
        (handlers.stream)(app, self.source);
    }

    fn close(&mut self) {
        self.rtc.disconnect();
        self.inbox = None;
        self.outbox = None;
    }

    /// Moves data both ways and sends what WebRTC has to send. Returns when it next needs a turn.
    fn pump(&mut self, socket: &UdpSocket, notify: &Arc<Notify>, handlers: &Handlers) -> Option<Instant> {
        if !self.rtc.is_alive() {
            return None;
        }
        if self.channel.is_none() && self.created.elapsed() > OPEN_TIMEOUT {
            self.close();
            return None;
        }
        if let Some(rx) = &mut self.outbox {
            while self.pending_bytes < MAX_PENDING {
                match rx.try_recv() {
                    Ok(chunk) => {
                        self.pending_bytes += chunk.len();
                        self.pending.push_back(chunk);
                    }
                    Err(mpsc::error::TryRecvError::Empty) => break,
                    Err(mpsc::error::TryRecvError::Disconnected) => {
                        self.outbox = None;
                        self.finishing = true;
                        break;
                    }
                }
            }
        }
        if let Some(mut channel) = self.channel.and_then(|id| self.rtc.channel(id)) {
            while let Some(front) = self.pending.front() {
                if channel.buffered_amount() > HIGH_WATER {
                    break;
                }
                match channel.write(true, front) {
                    Ok(true) => {
                        self.pending_bytes -= front.len();
                        self.pending.pop_front();
                    }
                    Ok(false) => break,
                    Err(_) => {
                        self.pending.clear();
                        self.finishing = true;
                        break;
                    }
                }
            }
        }
        if self.finishing && self.pending.is_empty() {
            self.close();
            return None;
        }
        loop {
            match self.rtc.poll_output() {
                Ok(Output::Transmit(t)) => {
                    let _ = socket.try_send_to(&t.contents, t.destination);
                }
                Ok(Output::Timeout(at)) => {
                    // Data waiting for room in the channel: look again soon.
                    let soon = Instant::now() + Duration::from_millis(20);
                    return Some(if self.pending.is_empty() { at } else { at.min(soon) });
                }
                Ok(Output::Event(event)) => match event {
                    Event::ChannelOpen(id, _) if self.channel.is_none() => self.open(id, notify, handlers),
                    Event::ChannelData(data) if Some(data.id) == self.channel => {
                        let Some(inbox) = &self.inbox else { continue };
                        if self.inbox_bytes.fetch_add(data.data.len(), Ordering::SeqCst) + data.data.len() > MAX_INBOX || inbox.send(data.data).is_err() {
                            self.close();
                            return None;
                        }
                    }
                    Event::ChannelClose(id) if Some(id) == self.channel => {
                        self.close();
                        return None;
                    }
                    Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                        self.close();
                        return None;
                    }
                    _ => {}
                },
                Err(_) => {
                    self.close();
                    return None;
                }
            }
        }
    }
}

/// Binds the sync port for WebRTC (UDP), on every address.
pub async fn bind(port: u16) -> std::io::Result<UdpSocket> {
    UdpSocket::bind(("0.0.0.0", port)).await
}

/// Serves browsers on `socket` until the task is aborted.
pub async fn serve(socket: UdpSocket, cert: DtlsCert, handlers: Handlers) {
    let port = socket.local_addr().map(|a| a.port()).unwrap_or(0);
    // The socket listens on every address, so packets do not say which one
    // they came to; each connection gets this one stand-in local address.
    let local = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    let notify = Arc::new(Notify::new());
    let mut peers: Vec<Peer> = Vec::new();
    let mut buf = vec![0u8; 2000];
    loop {
        let now = Instant::now();
        let mut next = now + Duration::from_secs(1);
        for peer in peers.iter_mut() {
            if peer.rtc.is_alive() {
                let _ = peer.rtc.handle_input(Input::Timeout(now));
            }
            if let Some(at) = peer.pump(&socket, &notify, &handlers) {
                next = next.min(at);
            }
        }
        peers.retain(|p| p.rtc.is_alive());
        let wait = next.saturating_duration_since(Instant::now());
        tokio::select! {
            received = socket.recv_from(&mut buf) => {
                let Ok((n, source)) = received else { continue };
                let packet = &buf[..n];
                let Ok(contents) = DatagramRecv::try_from(packet) else { continue };
                let input = Input::Receive(Instant::now(), Receive { proto: Protocol::Udp, source, destination: local, contents });
                if let Some(peer) = peers.iter_mut().find(|p| p.rtc.is_alive() && p.rtc.accepts(&input)) {
                    if peer.rtc.handle_input(input).is_err() {
                        peer.close();
                    }
                    continue;
                }
                // Someone new: only a binding request with one of our usernames starts a connection.
                let Ok(stun) = StunMessage::parse(packet) else { continue };
                let Some((local_ufrag, remote_ufrag)) = stun.split_username().filter(|_| stun.is_binding_request()) else { continue };
                if !valid_ufrag(local_ufrag) || !valid_ufrag(remote_ufrag) || peers.len() >= MAX_PEERS || !(handlers.allowed)(source.ip()) {
                    continue;
                }
                let Ok(mut peer) = Peer::new(&cert, local, local_ufrag, remote_ufrag, source) else { continue };
                if peer.rtc.handle_input(input).is_ok() {
                    peers.push(peer);
                }
            }
            _ = notify.notified() => {}
            _ = tokio::time::sleep(wait) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_same_certificate() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_or_create_cert(dir.path()).unwrap();
        let b = load_or_create_cert(dir.path()).unwrap();
        assert_eq!(fingerprint(&a), fingerprint(&b));
        assert_eq!(fingerprint(&a).len(), 64);
    }

    #[test]
    fn a_damaged_certificate_file_is_no_panic() {
        assert_eq!(hex_vec(" 00ff "), Some(vec![0, 255]));
        assert_eq!(hex_vec("a€"), None);
    }

    #[test]
    fn only_our_usernames() {
        assert!(valid_ufrag("cc1abcdefghijklmnopqrstu"));
        assert!(!valid_ufrag("cc1short"));
        assert!(!valid_ufrag("xx1abcdefghijklmnopqrstu"));
        assert!(!valid_ufrag("cc1abcdefghijklmnop/rstu"));
    }
}
