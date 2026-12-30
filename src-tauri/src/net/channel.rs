//! The encrypted channel between two CreaCore devices: the Noise protocol
//! (X25519, ChaChaPoly, BLAKE2s) over TCP.
//!
//! - `Noise_XX`: both sides prove they hold their long-term key; the caller
//!   then checks that key against its paired devices. Used for every normal
//!   connection.
//! - `Noise_XXpsk3`: pairing. The invitation's one-time secret is mixed into
//!   the handshake, so only someone who has the invitation (the QR code or
//!   the copied code) can complete it.
//!
//! Every message after the handshake is encrypted and authenticated, with
//! forward secrecy. Messages longer than one Noise frame are split.

use std::sync::{Arc, Mutex};

use snow::{HandshakeState, TransportState};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::error::{AppError, AppResult};
use crate::util::Locked;

pub const NOISE_CONNECT: &str = "Noise_XX_25519_ChaChaPoly_BLAKE2s";
pub const NOISE_PAIR: &str = "Noise_XXpsk3_25519_ChaChaPoly_BLAKE2s";
/// Bound into the handshake: a change of protocol fails it instead of misreading messages.
const PROLOGUE: &[u8] = b"creacore-net/1";
/// Sent in plain text before the handshake, so the listener knows which pattern follows.
const MAGIC: &[u8; 3] = b"CC1";
const MAX_FRAME: usize = 65535;
const TAG: usize = 16;
const CHUNK: usize = MAX_FRAME - TAG;
/// Larger messages are refused; file contents travel in smaller pieces.
pub const MAX_MESSAGE: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Connect = 1,
    Pair = 2,
}

pub struct Established {
    /// The other device's long-term public key, proven by the handshake.
    pub remote_static: [u8; 32],
    /// Unique to this handshake; both sides derive the same verification code from it.
    pub hash: Vec<u8>,
    pub transport: TransportState,
}

/// Six digits both devices show while pairing ("123 456"), from the handshake.
pub fn verification_code(hash: &[u8]) -> String {
    let n = u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]]) % 1_000_000;
    format!("{:03} {:03}", n / 1000, n % 1000)
}

fn noise_error(e: snow::Error) -> AppError {
    AppError::Command(format!("secure connection failed: {e}"))
}

async fn write_frame<W: AsyncWrite + Unpin>(w: &mut W, bytes: &[u8]) -> AppResult<()> {
    let len = u16::try_from(bytes.len()).map_err(|_| AppError::Internal("frame too large".into()))?;
    w.write_all(&len.to_be_bytes()).await?;
    w.write_all(bytes).await?;
    Ok(())
}

async fn read_frame<R: AsyncRead + Unpin>(r: &mut R) -> AppResult<Vec<u8>> {
    let mut len = [0u8; 2];
    r.read_exact(&mut len).await?;
    let mut bytes = vec![0u8; u16::from_be_bytes(len) as usize];
    r.read_exact(&mut bytes).await?;
    Ok(bytes)
}

fn builder<'a>(mode: Mode, private: &'a [u8; 32], psk: Option<&'a [u8; 32]>, prologue: &'a [u8]) -> AppResult<snow::Builder<'a>> {
    let params = if mode == Mode::Pair { NOISE_PAIR } else { NOISE_CONNECT };
    let mut builder = snow::Builder::new(params.parse().expect("noise parameters"))
        .local_private_key(private)
        .map_err(noise_error)?
        .prologue(prologue)
        .map_err(noise_error)?;
    if mode == Mode::Pair {
        let psk = psk.ok_or_else(|| AppError::Internal("pairing needs a secret".into()))?;
        builder = builder.psk(3, psk).map_err(noise_error)?;
    }
    Ok(builder)
}

fn prologue(mode: Mode) -> Vec<u8> {
    let mut p = PROLOGUE.to_vec();
    p.push(mode as u8);
    p
}

fn finish(state: HandshakeState) -> AppResult<Established> {
    let remote_static: [u8; 32] = state
        .get_remote_static()
        .and_then(|k| k.try_into().ok())
        .ok_or_else(|| AppError::Command("the other device sent no key".into()))?;
    let hash = state.get_handshake_hash().to_vec();
    let transport = state.into_transport_mode().map_err(noise_error)?;
    Ok(Established { remote_static, hash, transport })
}

/// The dialing side: `-> e`, `<- e, ee, s, es`, `-> s, se` (and the secret when pairing).
pub async fn initiate<S: AsyncRead + AsyncWrite + Unpin>(stream: &mut S, mode: Mode, private: &[u8; 32], psk: Option<&[u8; 32]>) -> AppResult<Established> {
    let mut header = MAGIC.to_vec();
    header.push(mode as u8);
    stream.write_all(&header).await?;
    let prologue = prologue(mode);
    let mut state = builder(mode, private, psk, &prologue)?.build_initiator().map_err(noise_error)?;
    let mut buf = vec![0u8; MAX_FRAME];
    let n = state.write_message(&[], &mut buf).map_err(noise_error)?;
    write_frame(stream, &buf[..n]).await?;
    let reply = read_frame(stream).await?;
    state.read_message(&reply, &mut buf).map_err(noise_error)?;
    let n = state.write_message(&[], &mut buf).map_err(noise_error)?;
    write_frame(stream, &buf[..n]).await?;
    stream.flush().await?;
    finish(state)
}

/// Reads which handshake the dialing side starts.
pub async fn read_mode<S: AsyncRead + Unpin>(stream: &mut S) -> AppResult<Mode> {
    let mut header = [0u8; 4];
    stream.read_exact(&mut header).await?;
    if &header[..3] != MAGIC {
        return Err(AppError::Command("not a CreaCore device".into()));
    }
    match header[3] {
        1 => Ok(Mode::Connect),
        2 => Ok(Mode::Pair),
        _ => Err(AppError::Command("unsupported connection type".into())),
    }
}

/// The listening side, after `read_mode`.
pub async fn respond<S: AsyncRead + AsyncWrite + Unpin>(stream: &mut S, mode: Mode, private: &[u8; 32], psk: Option<&[u8; 32]>) -> AppResult<Established> {
    let prologue = prologue(mode);
    let mut state = builder(mode, private, psk, &prologue)?.build_responder().map_err(noise_error)?;
    let mut buf = vec![0u8; MAX_FRAME];
    let first = read_frame(stream).await?;
    state.read_message(&first, &mut buf).map_err(noise_error)?;
    let n = state.write_message(&[], &mut buf).map_err(noise_error)?;
    write_frame(stream, &buf[..n]).await?;
    stream.flush().await?;
    let last = read_frame(stream).await?;
    state.read_message(&last, &mut buf).map_err(noise_error)?;
    finish(state)
}

/// Shared by both directions: Noise keeps separate keys and counters for each.
pub type Transport = Arc<Mutex<TransportState>>;

/// Sends one message: a frame with its length, then the content in frames.
pub async fn send<W: AsyncWrite + Unpin>(w: &mut W, transport: &Transport, message: &[u8]) -> AppResult<()> {
    if message.len() > MAX_MESSAGE {
        return Err(AppError::Internal("message too large".into()));
    }
    let mut frames = Vec::with_capacity(message.len() / CHUNK + 2);
    {
        let mut t = transport.locked();
        let mut buf = vec![0u8; MAX_FRAME];
        let n = t.write_message(&(message.len() as u32).to_be_bytes(), &mut buf).map_err(noise_error)?;
        frames.push(buf[..n].to_vec());
        for chunk in message.chunks(CHUNK) {
            let n = t.write_message(chunk, &mut buf).map_err(noise_error)?;
            frames.push(buf[..n].to_vec());
        }
    }
    for frame in frames {
        write_frame(w, &frame).await?;
    }
    w.flush().await?;
    Ok(())
}

/// Receives one message; fails on anything not encrypted by the other device.
pub async fn recv<R: AsyncRead + Unpin>(r: &mut R, transport: &Transport) -> AppResult<Vec<u8>> {
    let mut buf = vec![0u8; MAX_FRAME];
    let header = read_frame(r).await?;
    let n = transport.locked().read_message(&header, &mut buf).map_err(noise_error)?;
    let len = u32::from_be_bytes(buf[..n].try_into().map_err(|_| AppError::Command("malformed message".into()))?) as usize;
    if len > MAX_MESSAGE {
        return Err(AppError::Command("message too large".into()));
    }
    let mut message = Vec::with_capacity(len);
    while message.len() < len {
        let frame = read_frame(r).await?;
        let n = transport.locked().read_message(&frame, &mut buf).map_err(noise_error)?;
        message.extend_from_slice(&buf[..n]);
    }
    if message.len() != len {
        return Err(AppError::Command("malformed message".into()));
    }
    Ok(message)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> [u8; 32] {
        let kp = snow::Builder::new(NOISE_CONNECT.parse().unwrap()).generate_keypair().unwrap();
        kp.private.as_slice().try_into().unwrap()
    }

    #[tokio::test]
    async fn connects_and_exchanges_large_messages() {
        let (a_key, b_key) = (keys(), keys());
        let (mut a, mut b) = tokio::io::duplex(1 << 20);
        let server = tokio::spawn(async move {
            let mode = read_mode(&mut b).await.unwrap();
            let est = respond(&mut b, mode, &b_key, None).await.unwrap();
            let t: Transport = Arc::new(Mutex::new(est.transport));
            let got = recv(&mut b, &t).await.unwrap();
            send(&mut b, &t, &got).await.unwrap();
            (mode, est.hash)
        });
        let est = initiate(&mut a, Mode::Connect, &a_key, None).await.unwrap();
        let t: Transport = Arc::new(Mutex::new(est.transport));
        let message: Vec<u8> = (0..200_000).map(|i| (i % 251) as u8).collect();
        send(&mut a, &t, &message).await.unwrap();
        assert_eq!(recv(&mut a, &t).await.unwrap(), message);
        let (mode, hash) = server.await.unwrap();
        assert_eq!(mode, Mode::Connect);
        assert_eq!(verification_code(&hash), verification_code(&est.hash));
    }

    /// Prints fixed handshakes for the web version's Noise code (src/lib/modules/sync/web/noise.test.ts):
    /// `cargo test print_noise_vectors -- --ignored --nocapture`.
    #[test]
    #[ignore = "prints values for the test of the web version"]
    fn print_noise_vectors() {
        let hex = super::super::identity::to_hex;
        for (mode, psk) in [(Mode::Connect, None), (Mode::Pair, Some([7u8; 32]))] {
            let prologue = prologue(mode);
            let (si, sr, ei, er) = ([1u8; 32], [2u8; 32], [3u8; 32], [4u8; 32]);
            let mut a = builder(mode, &si, psk.as_ref(), &prologue).unwrap().fixed_ephemeral_key_for_testing_only(&ei).build_initiator().unwrap();
            let mut b = builder(mode, &sr, psk.as_ref(), &prologue).unwrap().fixed_ephemeral_key_for_testing_only(&er).build_responder().unwrap();
            let (mut m, mut out) = (vec![0u8; 1024], vec![0u8; 1024]);
            let n1 = a.write_message(&[], &mut m).unwrap();
            let msg1 = m[..n1].to_vec();
            b.read_message(&msg1, &mut out).unwrap();
            let n2 = b.write_message(&[], &mut m).unwrap();
            let msg2 = m[..n2].to_vec();
            a.read_message(&msg2, &mut out).unwrap();
            let n3 = a.write_message(&[], &mut m).unwrap();
            let msg3 = m[..n3].to_vec();
            b.read_message(&msg3, &mut out).unwrap();
            let hash = a.get_handshake_hash().to_vec();
            let mut ta = a.into_transport_mode().unwrap();
            let mut tb = b.into_transport_mode().unwrap();
            let n = ta.write_message(b"hello", &mut m).unwrap();
            let t1 = m[..n].to_vec();
            let n = tb.write_message(b"world", &mut m).unwrap();
            let t2 = m[..n].to_vec();
            println!(
                "{{ mode: {}, msg1: '{}', msg2: '{}', msg3: '{}', hash: '{}', fromInitiator: '{}', fromResponder: '{}' }},",
                mode as u8, hex(&msg1), hex(&msg2), hex(&msg3), hex(&hash), hex(&t1), hex(&t2)
            );
        }
    }

    #[tokio::test]
    async fn pairing_fails_with_the_wrong_secret() {
        let (a_key, b_key) = (keys(), keys());
        let (mut a, mut b) = tokio::io::duplex(1 << 16);
        let server = tokio::spawn(async move {
            let mode = read_mode(&mut b).await.unwrap();
            respond(&mut b, mode, &b_key, Some(&[1u8; 32])).await.is_ok()
        });
        let client = initiate(&mut a, Mode::Pair, &a_key, Some(&[2u8; 32])).await;
        assert!(!server.await.unwrap(), "the listener must reject a wrong secret");
        drop(client);
    }
}
