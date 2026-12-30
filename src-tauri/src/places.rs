//! Places for the file explorer: the user's standard folders (Desktop,
//! Downloads, ...) and the drives or volumes with their free space.

use std::path::{Path, PathBuf};

use serde::Serialize;
#[cfg(not(target_os = "android"))]
use tauri::Manager;
use tauri::{AppHandle, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// `home`, `desktop`, `documents`, `downloads`, `pictures`, `music`, `videos` or `camera`.
    pub kind: &'static str,
    pub name: String,
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    /// Label such as "Local Disk (C:)".
    pub name: String,
    pub path: String,
    /// `fixed`, `removable`, `network`, `optical` or `other`.
    pub kind: &'static str,
    pub total: Option<u64>,
    pub free: Option<u64>,
}

#[derive(Serialize)]
pub struct Places {
    pub places: Vec<Place>,
    pub drives: Vec<Drive>,
}

pub fn places<R: Runtime>(app: &AppHandle<R>) -> Places {
    Places { places: standard_folders(app), drives: drives() }
}

/// The standard folders of these kinds that this system has (a phone has no Desktop).
pub fn folders_of<R: Runtime>(app: &AppHandle<R>, kinds: &[&str]) -> Vec<PathBuf> {
    standard_folders(app).into_iter().filter(|p| kinds.contains(&p.kind)).map(|p| p.path.into()).collect()
}

#[cfg(not(target_os = "android"))]
fn place(kind: &'static str, name: &str, path: PathBuf) -> Option<Place> {
    path.is_dir().then(|| Place { kind, name: name.to_string(), path: path.display().to_string() })
}

#[cfg(not(target_os = "android"))]
fn standard_folders<R: Runtime>(app: &AppHandle<R>) -> Vec<Place> {
    let p = app.path();
    [
        ("home", "Home", p.home_dir()),
        ("desktop", "Desktop", p.desktop_dir()),
        ("downloads", "Downloads", p.download_dir()),
        ("documents", "Documents", p.document_dir()),
        ("pictures", "Pictures", p.picture_dir()),
        ("music", "Music", p.audio_dir()),
        ("videos", "Videos", p.video_dir()),
    ]
    .into_iter()
    .filter_map(|(kind, name, dir)| place(kind, name, dir.ok()?))
    .collect()
}

/// Shared storage of the phone (readable with "All files access").
#[cfg(target_os = "android")]
pub const ANDROID_STORAGE: &str = "/storage/emulated/0";

#[cfg(target_os = "android")]
fn standard_folders<R: Runtime>(_app: &AppHandle<R>) -> Vec<Place> {
    let root = Path::new(ANDROID_STORAGE);
    [
        ("home", "Internal Storage", ""),
        ("downloads", "Download", "Download"),
        ("documents", "Documents", "Documents"),
        ("camera", "Camera", "DCIM/Camera"),
        ("pictures", "Pictures", "Pictures"),
        ("music", "Music", "Music"),
        ("videos", "Movies", "Movies"),
    ]
    .into_iter()
    .filter_map(|(kind, name, rel)| {
        let path = if rel.is_empty() { root.to_path_buf() } else { root.join(rel) };
        // Without storage access the folders cannot be checked: list them anyway.
        Some(Place { kind, name: name.to_string(), path: path.display().to_string() })
    })
    .collect()
}

// ---- drives -------------------------------------------------------------------

#[cfg(windows)]
fn drives() -> Vec<Drive> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};

    // SAFETY: takes nothing and returns a number.
    let mask = unsafe { GetLogicalDrives() };
    let mut out = Vec::new();
    for i in 0..26u32 {
        if mask & (1 << i) == 0 {
            continue;
        }
        let letter = char::from(b'A' + i as u8);
        let root = format!("{letter}:\\");
        let wide: Vec<u16> = root.encode_utf16().chain(Some(0)).collect();
        let root_w = PCWSTR(wide.as_ptr());
        // DRIVE_REMOVABLE 2, DRIVE_FIXED 3, DRIVE_REMOTE 4, DRIVE_CDROM 5.
        // SAFETY: `wide` ends with a zero and lives until the end of this round, as in the calls below.
        let kind = match unsafe { GetDriveTypeW(root_w) } {
            2 => "removable",
            3 => "fixed",
            4 => "network",
            5 => "optical",
            _ => "other",
        };
        let mut label = [0u16; 261];
        // SAFETY: `root_w` as above; `label` is passed as a slice, with its length.
        let has_label = unsafe { GetVolumeInformationW(root_w, Some(&mut label), None, None, None, None) }.is_ok();
        let label = if has_label { String::from_utf16_lossy(&label[..label.iter().position(|&c| c == 0).unwrap_or(0)]) } else { String::new() };
        let (total, free) = space(Path::new(&root));
        let fallback = match kind {
            "removable" => "USB Drive",
            "network" => "Network Drive",
            "optical" => "DVD Drive",
            _ => "Local Disk",
        };
        let name = format!("{} ({letter}:)", if label.is_empty() { fallback } else { &label });
        out.push(Drive { name, path: root, kind, total, free });
    }
    out
}

/// Size and free bytes of the disk that a folder is on.
#[cfg(windows)]
pub fn space(folder: &Path) -> (Option<u64>, Option<u64>) {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    // With a backslash at the end, which network folders need.
    let wide: Vec<u16> = folder.join("").as_os_str().encode_wide().chain(Some(0)).collect();
    let (mut free, mut total) = (0u64, 0u64);
    // SAFETY: `wide` ends with a zero; it and both numbers outlive the call.
    let sized = unsafe { GetDiskFreeSpaceExW(windows::core::PCWSTR(wide.as_ptr()), Some(&mut free), Some(&mut total), None) }.is_ok();
    (sized.then_some(total), sized.then_some(free))
}

/// Size and free bytes of the disk that a folder is on.
#[cfg(unix)]
pub fn space(path: &Path) -> (Option<u64>, Option<u64>) {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(path.as_os_str().as_bytes()) else { return (None, None) };
    // SAFETY: a struct of numbers, for which zero is a value.
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` ends with a zero, and `stat` is ours to fill.
    if unsafe { libc::statvfs(c.as_ptr(), &mut stat) } != 0 {
        return (None, None);
    }
    let block = stat.f_frsize as u64;
    (Some(stat.f_blocks as u64 * block), Some(stat.f_bavail as u64 * block))
}

#[cfg(all(unix, not(target_os = "android")))]
fn drives() -> Vec<Drive> {
    let mut out = Vec::new();
    let mut add = |name: String, path: PathBuf, kind: &'static str| {
        let (total, free) = space(&path);
        out.push(Drive { name, path: path.display().to_string(), kind, total, free });
    };
    if cfg!(target_os = "macos") {
        // Volumes lists the startup disk too (as a link to "/").
        add("Macintosh HD".into(), PathBuf::from("/"), "fixed");
        for entry in std::fs::read_dir("/Volumes").into_iter().flatten().flatten() {
            let path = entry.path();
            if std::fs::read_link(&path).is_ok() {
                continue;
            }
            add(entry.file_name().to_string_lossy().into_owned(), path, "removable");
        }
    } else {
        add("File System".into(), PathBuf::from("/"), "fixed");
        let user = std::env::var("USER").unwrap_or_default();
        for base in [format!("/media/{user}"), format!("/run/media/{user}"), "/mnt".to_string()] {
            for entry in std::fs::read_dir(&base).into_iter().flatten().flatten() {
                if entry.path().is_dir() {
                    add(entry.file_name().to_string_lossy().into_owned(), entry.path(), "removable");
                }
            }
        }
    }
    out
}

#[cfg(target_os = "android")]
fn drives() -> Vec<Drive> {
    let root = PathBuf::from(ANDROID_STORAGE);
    let (total, free) = space(&root);
    let mut out = vec![Drive { name: "Internal Storage".into(), path: root.display().to_string(), kind: "fixed", total, free }];
    // SD cards and USB drives appear as /storage/XXXX-XXXX.
    for entry in std::fs::read_dir("/storage").into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "emulated" || name == "self" {
            continue;
        }
        let (total, free) = space(&entry.path());
        out.push(Drive { name: format!("SD Card ({name})"), path: entry.path().display().to_string(), kind: "removable", total, free });
    }
    out
}

#[cfg(not(any(windows, unix)))]
fn drives() -> Vec<Drive> {
    Vec::new()
}

