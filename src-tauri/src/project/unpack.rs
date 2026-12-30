//! Archives other than zip: tar (also compressed), 7z and rar.
//!
//! These cannot be read from the middle, so the archive is unpacked once into
//! one plain tar file in the cache folder, in which every file has a known
//! place. Compressed tars are unpacked here; for 7z and rar the system's
//! bsdtar (part of Windows and macOS) makes the tar. Nothing is written under
//! the names in an archive, so those cannot point outside a folder.
//!
//! bsdtar must not get a compressed file: it looks for itself what is inside,
//! and also reads mtree, a list that names files anywhere on this computer or
//! another one, which then come out as if they were in the archive.

use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::error::{AppError, AppResult};
use crate::util::{clear_old, hide_window, Locked};

/// Unpacked size at which reading stops: a small archive can hold very much.
const MAX_UNPACKED: u64 = 8 * 1024 * 1024 * 1024;
/// Unpacked archives that were not used for this long go away.
const KEEP: Duration = Duration::from_secs(2 * 24 * 60 * 60);

static CACHE: OnceLock<PathBuf> = OnceLock::new();

#[derive(Clone, Debug)]
pub struct Item {
    /// With `/`, without one at the start or the end.
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<u64>,
    position: u64,
}

pub struct Unpacked {
    tar: PathBuf,
    pub items: Vec<Item>,
}

/// Called once at the start; also clears what was left there.
pub fn set_cache(folder: PathBuf) {
    let _ = CACHE.set(folder.clone());
    std::thread::spawn(move || clear_old(&folder, KEEP));
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Tar,
    Compressed(Compression),
    /// 7z and rar, for bsdtar.
    Other,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Compression {
    Gzip,
    Bzip2,
    Xz,
    Zstd,
}

impl Compression {
    fn of(head: &[u8]) -> Option<Self> {
        [(&b"\x1f\x8b"[..], Self::Gzip), (b"BZh", Self::Bzip2), (b"\xfd7zXZ\0", Self::Xz), (b"\x28\xb5\x2f\xfd", Self::Zstd)].into_iter().find(|(magic, _)| head.starts_with(magic)).map(|(_, kind)| kind)
    }

    fn reader(self, file: BufReader<File>) -> Box<dyn Read> {
        // Each can be several compressed files after another, which count as one.
        match self {
            Self::Gzip => Box::new(flate2::bufread::MultiGzDecoder::new(file)),
            Self::Bzip2 => Box::new(bzip2::bufread::MultiBzDecoder::new(file)),
            Self::Xz => Box::new(lzma_rust2::XzReader::new(file, true)),
            Self::Zstd => Box::new(Zstd { source: file, decoder: ruzstd::decoding::FrameDecoder::new(), started: false }),
        }
    }
}

/// Reads all frames of a zstd file; the library reads one.
struct Zstd<R> {
    source: R,
    decoder: ruzstd::decoding::FrameDecoder,
    /// Whether the decoder is in a frame.
    started: bool,
}

impl<R: BufRead> Read for Zstd<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        use ruzstd::decoding::errors::{FrameDecoderError, ReadFrameHeaderError};
        use ruzstd::decoding::BlockDecodingStrategy;
        use std::io::Error;
        if buf.is_empty() {
            return Ok(0);
        }
        loop {
            if self.decoder.can_collect() > 0 {
                return self.decoder.read(buf);
            }
            if self.started && !self.decoder.is_finished() {
                self.decoder.decode_blocks(&mut self.source, BlockDecodingStrategy::UptoBlocks(1)).map_err(Error::other)?;
                continue;
            }
            if self.started {
                self.started = false;
                if self.decoder.get_checksum_from_data().is_some_and(|sum| self.decoder.get_calculated_checksum() != Some(sum)) {
                    return Err(Error::other("the file is damaged (checksum mismatch)"));
                }
            }
            if self.source.fill_buf()?.is_empty() {
                return Ok(0);
            }
            match self.decoder.init(&mut self.source) {
                Ok(()) => self.started = true,
                // A frame with notes of another program.
                Err(FrameDecoderError::ReadFrameHeaderError(ReadFrameHeaderError::SkipFrame { length, .. })) => {
                    std::io::copy(&mut self.source.by_ref().take(length.into()), &mut std::io::sink())?;
                }
                Err(error) => return Err(Error::other(error)),
            }
        }
    }
}

/// What the file starts with; None for zip and everything unknown.
fn kind(path: &Path) -> std::io::Result<Option<Kind>> {
    let mut head = Vec::new();
    File::open(path)?.take(512).read_to_end(&mut head)?;
    Ok(if let Some(compression) = Compression::of(&head) {
        Some(Kind::Compressed(compression))
    } else if is_tar(&head) {
        Some(Kind::Tar)
    } else if [&b"7z\xbc\xaf\x27\x1c"[..], b"Rar!\x1a\x07"].iter().any(|magic| head.starts_with(magic)) {
        Some(Kind::Other)
    } else {
        None
    })
}

fn is_tar(head: &[u8]) -> bool {
    head.get(257..262) == Some(b"ustar")
}

/// A tar from before `ustar`, known by the sum of its first 512 bytes, in which the sum itself counts as spaces.
fn is_old_tar(head: &[u8]) -> bool {
    let Some(sum) = head.get(148..156).filter(|_| head.len() == 512) else { return false };
    let stated = std::str::from_utf8(sum).ok().and_then(|s| u32::from_str_radix(s.trim_matches(['\0', ' ']), 8).ok());
    let real: u32 = head.iter().enumerate().map(|(i, b)| if (148..156).contains(&i) { 32 } else { u32::from(*b) }).sum();
    stated == Some(real)
}

pub fn handles(path: &Path) -> bool {
    matches!(kind(path), Ok(Some(_)))
}

/// The contents of an archive that is no zip.
pub fn open(path: &Path) -> AppResult<Arc<Unpacked>> {
    /// Held while the archive is unpacked: two requests for one must not both do that.
    type Place = Arc<Mutex<Option<Arc<Unpacked>>>>;
    /// The archives used last, so that opening folder after folder reads nothing again.
    static RECENT: Mutex<Vec<(u64, Place)>> = Mutex::new(Vec::new());
    let meta = std::fs::metadata(path)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    // The number changes when what is made of an archive does.
    (2, path, meta.len(), meta.modified().ok()).hash(&mut hasher);
    let key = hasher.finish();
    let place = {
        // Only for a moment, so that a large archive does not hold up the others.
        let mut recent = RECENT.locked();
        let place = recent.iter().position(|(k, _)| *k == key).map(|at| recent.remove(at).1).unwrap_or_default();
        recent.push((key, place.clone()));
        if recent.len() > 8 {
            // One that is in use has to stay, or the next request would unpack it again.
            if let Some(at) = recent.iter().position(|(_, p)| Arc::strong_count(p) == 1) {
                recent.remove(at);
            }
        }
        place
    };
    let mut place = place.locked();
    if let Some(unpacked) = place.as_ref().filter(|u| u.tar.exists()) {
        return Ok(unpacked.clone());
    }
    let unpacked = Arc::new(unpack(path, key)?);
    *place = Some(unpacked.clone());
    Ok(unpacked)
}

fn unpack(path: &Path, key: u64) -> AppResult<Unpacked> {
    let kind = kind(path)?.ok_or_else(|| AppError::InvalidArgument(format!("{} is not a readable archive", path.display())))?;
    if kind == Kind::Tar {
        return Ok(Unpacked { tar: path.to_path_buf(), items: index(path)? });
    }
    let cache = CACHE.get().cloned().unwrap_or_else(|| std::env::temp_dir().join(format!("creacore-archives-{}", std::process::id())));
    std::fs::create_dir_all(&cache)?;
    let tar = cache.join(format!("{key:016x}.tar"));
    if let (true, Ok(items)) = (tar.exists(), index(&tar)) {
        // Used again: keep it longer.
        let _ = File::options().write(true).open(&tar).and_then(|f| f.set_modified(SystemTime::now()));
        return Ok(Unpacked { tar, items });
    }
    let part = tar.with_extension("part");
    let done = match kind {
        Kind::Compressed(compression) => decompress(path, compression, &part),
        _ => convert(path, &part),
    };
    if let Err(error) = done.and_then(|()| Ok(crate::storage::atomic::replace(&part, &tar)?)) {
        let _ = std::fs::remove_file(&part);
        return Err(error);
    }
    match index(&tar) {
        Ok(items) => Ok(Unpacked { tar, items }),
        Err(error) => {
            let _ = std::fs::remove_file(&tar);
            Err(error)
        }
    }
}

fn copy_limited(from: impl Read, to: &Path) -> AppResult<u64> {
    let mut out = File::create(to)?;
    let size = std::io::copy(&mut from.take(MAX_UNPACKED + 1), &mut out)?;
    if size > MAX_UNPACKED {
        return Err(AppError::InvalidArgument("this archive is too large to open; unpack it with another program".into()));
    }
    out.flush()?;
    Ok(size)
}

/// A tar, or one file, which then becomes a tar with that file.
fn decompress(path: &Path, compression: Compression, to: &Path) -> AppResult<()> {
    let mut reader = compression.reader(BufReader::new(File::open(path)?));
    let mut head = Vec::new();
    reader.by_ref().take(512).read_to_end(&mut head).map_err(|e| AppError::Command(format!("The archive cannot be read: {e}")))?;
    let tar = is_tar(&head) || is_old_tar(&head);
    let whole = std::io::Cursor::new(head).chain(reader);
    if tar {
        copy_limited(whole, to)?;
        return Ok(());
    }
    let single = to.with_extension("single");
    let made = copy_limited(whole, &single).and_then(|size| {
        let mut header = tar::Header::new_gnu();
        header.set_size(size);
        header.set_mode(0o644);
        let name = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
        let mut tar = tar::Builder::new(File::create(to)?);
        tar.append_data(&mut header, name, File::open(&single)?)?;
        tar.finish()?;
        Ok(())
    });
    let _ = std::fs::remove_file(single);
    made
}

/// bsdtar reads 7z and rar. On Linux `tar` is another program that does not.
fn bsdtar() -> PathBuf {
    if cfg!(windows) {
        // From its own folder: a `tar.exe` lying elsewhere must not run.
        return PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32").join("tar.exe");
    }
    if cfg!(target_os = "macos") {
        return "/usr/bin/tar".into();
    }
    ["/usr/bin/bsdtar", "/usr/local/bin/bsdtar", "/bin/bsdtar"].iter().map(PathBuf::from).find(|p| p.exists()).unwrap_or_else(|| "bsdtar".into())
}

fn convert(path: &Path, to: &Path) -> AppResult<()> {
    let mut command = Command::new(bsdtar());
    let mut source = std::ffi::OsString::from("@");
    source.push(std::path::absolute(path)?);
    // 7z and rar know the letters of their names, which only pax keeps.
    command.args(["-c", "-f", "-", "--format", "pax"]);
    // Otherwise it asks for one in the terminal that started CreaCore.
    #[cfg(unix)]
    command.args(["--passphrase", "-"]).env("LC_ALL", if cfg!(target_os = "macos") { "en_US.UTF-8" } else { "C.UTF-8" });
    command.arg(source).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    hide_window(&mut command);
    let mut child = command.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => AppError::Command("Opening this kind of archive needs bsdtar (the package libarchive-tools or bsdtar)".into()),
        _ => e.into(),
    })?;
    let mut errors = child.stderr.take().expect("piped");
    let errors = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = errors.by_ref().take(16 * 1024).read_to_end(&mut text);
        let _ = std::io::copy(&mut errors, &mut std::io::sink());
        String::from_utf8_lossy(&text).trim().to_string()
    });
    let copied = copy_limited(child.stdout.take().expect("piped"), to);
    if copied.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    let message = errors.join().unwrap_or_default();
    copied?;
    if status.success() {
        return Ok(());
    }
    let last = message.lines().last().unwrap_or("").trim_start_matches("tar.exe: ").trim_start_matches("bsdtar: ").trim_start_matches("tar: ").to_string();
    let locked = ["encrypt", "passphrase", "password"].iter().any(|w| message.to_lowercase().contains(w));
    Err(AppError::Command(if locked { "This archive has a password, which CreaCore cannot open".into() } else { format!("The archive cannot be read: {last}") }))
}

fn index(tar: &Path) -> AppResult<Vec<Item>> {
    let mut archive = tar::Archive::new(BufReader::new(File::open(tar)?));
    let mut items: Vec<Item> = Vec::new();
    for entry in archive.entries_with_seek()? {
        let entry = entry?;
        let name = clean(&String::from_utf8_lossy(&entry.path_bytes()));
        let kind = entry.header().entry_type();
        if name.is_empty() {
            continue;
        }
        let modified = entry.header().mtime().ok().filter(|t| *t > 0).and_then(|t| t.checked_mul(1000));
        let mut item = Item { name, is_dir: kind.is_dir(), size: entry.size(), modified, position: entry.raw_file_position() };
        if kind.is_hard_link() {
            // The same file under another name.
            let target = entry.link_name_bytes().map(|n| clean(&String::from_utf8_lossy(&n)));
            let Some(found) = items.iter().rev().find(|i| Some(&i.name) == target.as_ref()) else { continue };
            (item.size, item.position) = (found.size, found.position);
        } else if !kind.is_dir() && !kind.is_file() && !kind.is_contiguous() {
            // Links and devices have nothing to show.
            continue;
        }
        items.push(item);
    }
    Ok(items)
}

fn clean(name: &str) -> String {
    name.replace('\\', "/").split('/').filter(|p| !p.is_empty() && *p != ".").collect::<Vec<_>>().join("/")
}

impl Unpacked {
    /// The last one with a name counts, as when a tar is unpacked.
    pub fn find(&self, name: &str) -> Option<&Item> {
        self.items.iter().rev().find(|i| i.name == name && !i.is_dir)
    }
    pub fn reader(&self, item: &Item) -> AppResult<impl Read> {
        let mut file = File::open(&self.tar)?;
        file.seek(SeekFrom::Start(item.position))?;
        Ok(BufReader::new(file).take(item.size))
    }
}

/// Now, as a date for a zip entry (in UTC).
pub fn zip_now() -> zip::DateTime {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    // Days to a date (Howard Hinnant's civil_from_days).
    let z = secs.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (day, month) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let year = yoe + era * 400 + i64::from(month <= 2);
    let time = secs.rem_euclid(86_400);
    zip::DateTime::from_date_and_time(year as u16, month as u8, day as u8, (time / 3600) as u8, (time / 60 % 60) as u8, (time % 60) as u8).unwrap_or_default()
}
