//! Files another device sends here ("Send to Device", photo backup).
//!
//! The sender first offers a list of names and sizes; nothing is written
//! until this device's user says yes. The files then arrive in pieces, only
//! into the folder chosen here, under names made safe here, and never over
//! an existing file. A sender cannot name a folder, and cannot send more
//! than it offered.

use std::collections::HashSet;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const MAX_FILES: usize = 1000;
/// Files are read and sent in pieces of this size.
pub const PIECE: usize = 1024 * 1024;
/// A transfer that is silent this long is given up.
pub const SILENCE: Duration = Duration::from_secs(300);

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Offered {
    pub name: String,
    pub size: u64,
    #[serde(default)]
    pub modified: Option<u64>,
}

struct Open {
    index: usize,
    file: File,
    part: PathBuf,
    target: PathBuf,
    written: u64,
}

/// One accepted offer.
pub struct Incoming {
    pub peer_id: String,
    pub backup: bool,
    folder: PathBuf,
    files: Vec<Offered>,
    /// Indexes that may still arrive.
    wanted: HashSet<usize>,
    open: Option<Open>,
    pub received: Vec<PathBuf>,
    pub last: Instant,
}

/// A plain file name: characters no system allows become "_".
pub fn safe_name(name: &str) -> String {
    let hidden = |c: char| matches!(c as u32, 0x200B..=0x200F | 0x202A..=0x202E | 0x2060..=0x2069 | 0xFEFF);
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .filter(|c| !hidden(*c))
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']);
    // Long names lose their middle, not their extension.
    let (stem, ext) = match cleaned.rfind('.') {
        Some(at) if at > 0 && cleaned.len() - at <= 16 => cleaned.split_at(at),
        _ => (cleaned, ""),
    };
    let mut short = String::new();
    for c in stem.chars() {
        if short.len() + c.len_utf8() > 180 {
            break;
        }
        short.push(c);
    }
    let out = format!("{short}{ext}");
    let device = out.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || (device.len() == 4 && (device.starts_with("COM") || device.starts_with("LPT")) && device.as_bytes()[3].is_ascii_digit());
    if out.is_empty() || reserved {
        format!("_{out}")
    } else {
        out
    }
}

/// "2026-03" for a time in milliseconds since 1970.
fn month(ms: Option<u64>) -> String {
    let Some(ms) = ms else { return "Undated".into() };
    // Days to a date (Howard Hinnant's civil_from_days).
    let days = (ms / 86_400_000).min(3_000_000) as i64 + 719_468;
    let era = days / 146_097;
    let doe = days - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}")
}

/// "a.jpg", "a 2.jpg", "a 3.jpg"
fn numbered(name: &str, n: usize) -> String {
    let (stem, ext) = match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    };
    if n == 1 { name.into() } else { format!("{stem} {n}{ext}") }
}

fn free_path(folder: &Path, name: &str) -> PathBuf {
    let mut n = 1;
    loop {
        let path = folder.join(numbered(name, n));
        if std::fs::symlink_metadata(&path).is_err() {
            return path;
        }
        n += 1;
    }
}

/// Tells Windows the file came from elsewhere, as browsers do: it then warns
/// before running a program and opens Office files protected.
fn mark_as_received(path: &Path) {
    #[cfg(windows)]
    {
        let mut stream = path.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        // Not every disk keeps such marks.
        let _ = std::fs::write(stream, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    let _ = path;
}

fn problem(text: &str) -> AppError {
    AppError::Command(text.into())
}

/// The offer as given, or why it is refused.
pub fn check_offer(files: &[Offered]) -> AppResult<u64> {
    if files.is_empty() || files.len() > MAX_FILES {
        return Err(AppError::InvalidArgument(format!("between 1 and {MAX_FILES} files at a time")));
    }
    files.iter().try_fold(0u64, |sum, f| sum.checked_add(f.size)).ok_or_else(|| AppError::InvalidArgument("bad sizes".into()))
}

impl Incoming {
    /// `folder` is made when it does not exist. For a backup, files that are
    /// already there (same name and size) are not wanted again.
    pub fn new(peer_id: &str, folder: PathBuf, files: Vec<Offered>, backup: bool) -> AppResult<Self> {
        std::fs::create_dir_all(&folder)?;
        let mut incoming = Self { peer_id: peer_id.into(), backup, folder, files, wanted: HashSet::new(), open: None, received: Vec::new(), last: Instant::now() };
        incoming.wanted = (0..incoming.files.len()).filter(|&i| !(backup && incoming.has(i))).collect();
        Ok(incoming)
    }

    fn folder_of(&self, index: usize) -> PathBuf {
        if self.backup { self.folder.join(month(self.files[index].modified)) } else { self.folder.clone() }
    }

    fn has(&self, index: usize) -> bool {
        let file = &self.files[index];
        let folder = self.folder_of(index);
        let name = safe_name(&file.name);
        // Also under the names `free_path` gives when two photos are called the same.
        (1..).map(|n| folder.join(numbered(&name, n))).map_while(|p| std::fs::metadata(p).ok()).any(|m| m.is_file() && m.len() == file.size)
    }

    pub fn wanted(&self) -> Vec<usize> {
        let mut out: Vec<usize> = self.wanted.iter().copied().collect();
        out.sort_unstable();
        out
    }

    /// The next piece of a file. Files come one after another, each in order.
    pub fn write(&mut self, index: usize, data: &[u8], last: bool) -> AppResult<()> {
        self.last = Instant::now();
        let result = self.piece(index, data, last);
        if result.is_err() {
            self.wanted.remove(&index);
            self.abandon();
        }
        result
    }

    fn piece(&mut self, index: usize, data: &[u8], last: bool) -> AppResult<()> {
        if !self.wanted.contains(&index) {
            return Err(problem("that file was not offered"));
        }
        if self.open.as_ref().is_some_and(|o| o.index != index) {
            return Err(problem("the file before this one is not complete"));
        }
        if self.open.is_none() {
            let folder = self.folder_of(index);
            std::fs::create_dir_all(&folder)?;
            let target = free_path(&folder, &safe_name(&self.files[index].name));
            let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let part = free_path(&folder, &format!(".{name}.creacore-part"));
            // Never an existing file, nor through a link.
            let file = OpenOptions::new().write(true).create_new(true).open(&part)?;
            self.open = Some(Open { index, file, part, target, written: 0 });
        }
        let size = self.files[index].size;
        let modified = self.files[index].modified;
        let open = self.open.as_mut().expect("opened above");
        open.written += data.len() as u64;
        if open.written > size {
            return Err(problem("more than was offered"));
        }
        open.file.write_all(data)?;
        if !last {
            return Ok(());
        }
        if open.written != size {
            return Err(problem("the file changed while it was sent"));
        }
        if let Some(ms) = modified {
            let _ = open.file.set_modified(SystemTime::from(UNIX_EPOCH + Duration::from_millis(ms.min(4_102_444_800_000))));
        }
        open.file.sync_all()?;
        let open = self.open.take().expect("still open");
        drop(open.file);
        if !self.backup {
            mark_as_received(&open.part);
            if let Some(ms) = modified {
                // Writing the mark changed the time.
                let _ = File::options().write(true).open(&open.part).and_then(|f| f.set_modified(UNIX_EPOCH + Duration::from_millis(ms.min(4_102_444_800_000))));
            }
        }
        // The name may have been taken in the meantime.
        let name = open.target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let target = free_path(open.target.parent().unwrap_or(&self.folder), &name);
        if let Err(e) = std::fs::rename(&open.part, &target) {
            let _ = std::fs::remove_file(&open.part);
            return Err(e.into());
        }
        self.wanted.remove(&index);
        self.received.push(target);
        Ok(())
    }

    fn abandon(&mut self) {
        if let Some(open) = self.open.take() {
            drop(open.file);
            let _ = std::fs::remove_file(&open.part);
        }
    }
}

impl Drop for Incoming {
    fn drop(&mut self) {
        self.abandon();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offer(name: &str, size: u64) -> Offered {
        Offered { name: name.into(), size, modified: Some(1_772_700_000_000) }
    }

    #[test]
    fn names_are_made_safe() {
        assert_eq!(safe_name("../../a.txt"), "a.txt");
        assert_eq!(safe_name("C:\\Windows\\x.dll"), "x.dll");
        assert_eq!(safe_name("a:b?.jpg"), "a_b_.jpg");
        assert_eq!(safe_name(".."), "_");
        assert_eq!(safe_name("con.txt"), "_con.txt");
        assert_eq!(safe_name("x. ."), "x");
        assert_eq!(safe_name("photo\u{202E}gpj.exe"), "photogpj.exe");
        assert!(safe_name(&format!("{}.jpeg", "é".repeat(300))).ends_with("é.jpeg"));
        assert!(safe_name(&"x".repeat(900)).len() <= 180);
    }

    #[test]
    fn months() {
        assert_eq!(month(Some(0)), "1970-01");
        assert_eq!(month(Some(1_772_700_000_000)), "2026-03");
        assert_eq!(month(Some(1_709_164_800_000)), "2024-02");
        assert_eq!(month(None), "Undated");
    }

    #[test]
    fn receives_only_what_was_offered() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), b"mine").unwrap();
        let mut inc = Incoming::new("p", dir.path().into(), vec![offer("a.txt", 5), offer("b.txt", 2), offer("empty", 0)], false).unwrap();
        inc.write(0, b"hel", false).unwrap();
        assert!(inc.write(1, b"xx", true).is_err(), "one after another");
        inc.write(0, b"lo", true).unwrap_err();
        // A failed file is over; the next one can still come.
        assert!(inc.write(1, b"xx", true).is_err());
        inc.write(2, b"", true).unwrap();
        assert!(inc.write(3, b"", true).is_err());
        drop(inc);

        let mut inc = Incoming::new("p", dir.path().into(), vec![offer("a.txt", 5), offer("b.txt", 2)], false).unwrap();
        inc.write(0, b"hel", false).unwrap();
        inc.write(0, b"lo", true).unwrap();
        assert_eq!(std::fs::read(dir.path().join("a.txt")).unwrap(), b"mine", "never over a file");
        assert_eq!(std::fs::read(dir.path().join("a 2.txt")).unwrap(), b"hello");
        let time = std::fs::metadata(dir.path().join("a 2.txt")).unwrap().modified().unwrap();
        assert_eq!(time.duration_since(UNIX_EPOCH).unwrap().as_millis(), 1_772_700_000_000);
        #[cfg(windows)]
        assert!(std::fs::read_to_string(dir.path().join("a 2.txt:Zone.Identifier")).unwrap().contains("ZoneId=3"));
        assert!(inc.write(0, b"again", true).is_err());
        assert!(inc.write(1, b"too much", true).is_err());
        drop(inc);
        assert!(!std::fs::read_dir(dir.path()).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("part")), "no leftovers");
    }

    #[test]
    fn a_backup_skips_what_it_has() {
        let dir = tempfile::tempdir().unwrap();
        let files = vec![offer("a.jpg", 1), offer("b.jpg", 1)];
        let mut inc = Incoming::new("p", dir.path().into(), files.clone(), true).unwrap();
        inc.write(0, b"x", true).unwrap();
        assert!(dir.path().join("2026-03/a.jpg").is_file());
        drop(inc);
        assert_eq!(Incoming::new("p", dir.path().into(), files, true).unwrap().wanted(), vec![1]);

        // Another photo of the same name is kept beside it, once.
        let other = vec![offer("a.jpg", 2)];
        let mut inc = Incoming::new("p", dir.path().into(), other.clone(), true).unwrap();
        inc.write(0, b"yy", true).unwrap();
        assert!(dir.path().join("2026-03/a 2.jpg").is_file());
        drop(inc);
        assert!(Incoming::new("p", dir.path().into(), other, true).unwrap().wanted().is_empty());
    }

    #[test]
    fn offers_have_limits() {
        assert!(check_offer(&[]).is_err());
        assert!(check_offer(&vec![offer("a", 1); MAX_FILES + 1]).is_err());
        assert!(check_offer(&[offer("a", u64::MAX), offer("b", 1)]).is_err());
        assert_eq!(check_offer(&[offer("a", 2), offer("b", 1)]).unwrap(), 3);
    }
}
