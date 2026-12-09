//! Windows "Open with" and default-app registration, and files passed on
//! the command line (a double-click in Explorer runs `creacore.exe <file>`).
//!
//! CreaCore registers for the current user only and never takes a type
//! over: each extension gets a `CreaCore.<ext>` ProgID listed under
//! `OpenWithProgids`, and the app's capabilities appear in Settings >
//! Default apps, where the user chooses. The ProgIDs carry the thumbnail
//! and preview handlers Windows already uses for the extension, so
//! Explorer keeps showing pictures and videos when CreaCore is the default
//! (a ProgID without them is why many apps make thumbnails disappear).

use std::path::{Path, PathBuf};

use serde::Deserialize;

pub const APP_NAME: &str = "CreaCore";
pub const PROG_ID_PREFIX: &str = "CreaCore.";
/// Shell extension slots copied into CreaCore's ProgIDs.
pub const THUMBNAIL_HANDLER: &str = "{e357fccd-a995-4576-b01f-234630154e96}";
pub const PREVIEW_HANDLER: &str = "{8895b1c6-b41f-4c1c-a562-0d564250836f}";
/// Windows' own thumbnail providers, used when the system lists none for a type.
const PHOTO_THUMBNAILS: &str = "{C7657C4A-9F68-40fa-A4DF-96BC08EB3551}";
const VIDEO_THUMBNAILS: &str = "{c5a40261-cd64-4ccf-84cb-c394da41d590}";

/// Types never registered, whatever editors claim: opening them must stay with Windows.
const NEVER: &[&str] = &["exe", "dll", "sys", "lnk", "url", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "cpl", "reg", "pif", "vbs", "ps1", "jar"];

#[derive(Debug, Clone, Deserialize)]
pub struct FileType {
    /// Extension without the dot.
    pub ext: String,
    /// Shown as the type in Explorer while CreaCore is the default ("PNG File").
    pub description: String,
}

/// Lower-cased, deduplicated extensions that may be registered, sorted.
pub fn clean(types: &[FileType]) -> Vec<FileType> {
    let mut out: Vec<FileType> = Vec::new();
    for t in types {
        let ext = t.ext.trim().trim_start_matches('.').to_ascii_lowercase();
        let valid = !ext.is_empty() && ext.len() <= 16 && ext.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if !valid || NEVER.contains(&ext.as_str()) || out.iter().any(|o| o.ext == ext) {
            continue;
        }
        let description = if t.description.trim().is_empty() { format!("{} File", ext.to_ascii_uppercase()) } else { t.description.trim().to_string() };
        out.push(FileType { ext, description });
    }
    out.sort_by(|a, b| a.ext.cmp(&b.ext));
    out
}

/// Fallback thumbnail provider by Windows' perceived type of an extension.
pub fn fallback_thumbnails(perceived: Option<&str>) -> Option<&'static str> {
    match perceived.map(str::to_ascii_lowercase).as_deref() {
        Some("image") => Some(PHOTO_THUMBNAILS),
        Some("video") => Some(VIDEO_THUMBNAILS),
        _ => None,
    }
}

/// Paths among command-line arguments (flags skipped), made absolute from `cwd`.
pub fn paths_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Vec<String> {
    args.into_iter()
        .filter(|a| !a.starts_with('-') && !a.is_empty())
        .map(|a| {
            let p = PathBuf::from(&a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .filter(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[cfg(windows)]
mod windows {
    use super::*;
    use winreg::enums::*;
    use winreg::RegKey;

    const CLASSES: &str = r"Software\Classes";
    const APP_KEY: &str = r"Software\CreaCore";
    const CAPABILITIES: &str = r"Software\CreaCore\Capabilities";

    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(event: i32, flags: u32, item1: *const core::ffi::c_void, item2: *const core::ffi::c_void);
    }

    /// Tells Explorer that associations changed, so icons and thumbnails refresh.
    fn notify() {
        const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
        // SAFETY: documented call with null items for SHCNE_ASSOCCHANGED.
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, 0, std::ptr::null(), std::ptr::null()) };
    }

    fn string(key: &RegKey, path: &str, name: &str) -> Option<String> {
        key.open_subkey(path).ok()?.get_value::<String, _>(name).ok().filter(|s| !s.trim().is_empty())
    }

    /// Handler Windows uses for `.ext` in slot `slot`: from the user's current
    /// default, the extension's class, the extension, or its system defaults.
    fn handler(ext: &str, slot: &str) -> Option<String> {
        let root = RegKey::predef(HKEY_CLASSES_ROOT);
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let dotted = format!(".{ext}");
        let mut places = Vec::new();
        if let Some(choice) = string(&user, &format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\{dotted}\UserChoice"), "ProgId") {
            places.push(choice);
        }
        if let Some(class) = string(&root, &dotted, "") {
            places.push(class);
        }
        places.push(dotted.clone());
        places.push(format!(r"SystemFileAssociations\{dotted}"));
        if let Some(perceived) = string(&root, &dotted, "PerceivedType") {
            places.push(format!(r"SystemFileAssociations\{perceived}"));
        }
        places
            .iter()
            .filter(|p| !p.starts_with(PROG_ID_PREFIX))
            .find_map(|p| string(&root, &format!(r"{p}\ShellEx\{slot}"), ""))
    }

    fn perceived(ext: &str) -> Option<String> {
        string(&RegKey::predef(HKEY_CLASSES_ROOT), &format!(".{ext}"), "PerceivedType")
    }

    /// What is registered now: "exe path|ext,ext,..." (to skip rewriting the same).
    fn signature(exe: &Path, types: &[FileType]) -> String {
        let exts: Vec<&str> = types.iter().map(|t| t.ext.as_str()).collect();
        format!("{}|{}", exe.display(), exts.join(","))
    }

    fn registered_exts(user: &RegKey) -> Vec<String> {
        user.open_subkey(format!(r"{CAPABILITIES}\FileAssociations"))
            .map(|k| k.enum_values().filter_map(Result::ok).map(|(name, _)| name.trim_start_matches('.').to_string()).collect())
            .unwrap_or_default()
    }

    pub fn register(exe: &Path, types: &[FileType]) -> std::io::Result<bool> {
        let types = clean(types);
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let wanted = signature(exe, &types);
        if string(&user, APP_KEY, "Registered").as_deref() == Some(wanted.as_str()) {
            return Ok(false);
        }
        remove(&user);
        let exe_text = exe.display().to_string();
        let command = format!("\"{exe_text}\" \"%1\"");
        let icon = format!("\"{exe_text}\",0");
        let exe_name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "creacore.exe".into());

        let (app, _) = user.create_subkey(format!(r"{CLASSES}\Applications\{exe_name}"))?;
        app.set_value("FriendlyAppName", &APP_NAME)?;
        app.create_subkey(r"shell\open\command")?.0.set_value("", &command)?;
        let (supported, _) = app.create_subkey("SupportedTypes")?;
        let (caps, _) = user.create_subkey(CAPABILITIES)?;
        caps.set_value("ApplicationName", &APP_NAME)?;
        caps.set_value("ApplicationDescription", &"Code, notes, images and video in one editor")?;
        caps.set_value("ApplicationIcon", &icon)?;
        let (assoc, _) = caps.create_subkey("FileAssociations")?;

        for t in &types {
            let prog_id = format!("{PROG_ID_PREFIX}{}", t.ext);
            let (class, _) = user.create_subkey(format!(r"{CLASSES}\{prog_id}"))?;
            class.set_value("", &t.description)?;
            class.set_value("FriendlyTypeName", &t.description)?;
            class.create_subkey("DefaultIcon")?.0.set_value("", &icon)?;
            class.create_subkey(r"shell\open\command")?.0.set_value("", &command)?;
            let thumbnails = handler(&t.ext, THUMBNAIL_HANDLER).or_else(|| fallback_thumbnails(perceived(&t.ext).as_deref()).map(str::to_string));
            if let Some(clsid) = thumbnails {
                class.create_subkey(format!(r"ShellEx\{THUMBNAIL_HANDLER}"))?.0.set_value("", &clsid)?;
            }
            if let Some(clsid) = handler(&t.ext, PREVIEW_HANDLER) {
                class.create_subkey(format!(r"ShellEx\{PREVIEW_HANDLER}"))?.0.set_value("", &clsid)?;
            }
            user.create_subkey(format!(r"{CLASSES}\.{}\OpenWithProgids", t.ext))?.0.set_value(&prog_id, &"")?;
            supported.set_value(format!(".{}", t.ext), &"")?;
            assoc.set_value(format!(".{}", t.ext), &prog_id)?;
        }
        user.create_subkey(r"Software\RegisteredApplications")?.0.set_value(APP_NAME, &CAPABILITIES)?;
        user.create_subkey(APP_KEY)?.0.set_value("Registered", &wanted)?;
        notify();
        Ok(true)
    }

    /// Removes everything `register` wrote; the extensions' own keys stay.
    fn remove(user: &RegKey) {
        for ext in registered_exts(user) {
            let prog_id = format!("{PROG_ID_PREFIX}{ext}");
            if let Ok(list) = user.open_subkey_with_flags(format!(r"{CLASSES}\.{ext}\OpenWithProgids"), KEY_ALL_ACCESS) {
                let _ = list.delete_value(&prog_id);
            }
            let _ = user.delete_subkey_all(format!(r"{CLASSES}\{prog_id}"));
        }
        if let Ok(apps) = user.open_subkey(format!(r"{CLASSES}\Applications")) {
            for name in apps.enum_keys().filter_map(Result::ok) {
                let ours = apps.open_subkey(&name).ok().and_then(|k| k.get_value::<String, _>("FriendlyAppName").ok()).as_deref() == Some(APP_NAME);
                if ours {
                    let _ = user.delete_subkey_all(format!(r"{CLASSES}\Applications\{name}"));
                }
            }
        }
        if let Ok(apps) = user.open_subkey_with_flags(r"Software\RegisteredApplications", KEY_ALL_ACCESS) {
            let _ = apps.delete_value(APP_NAME);
        }
        let _ = user.delete_subkey_all(APP_KEY);
    }

    pub fn unregister() -> std::io::Result<()> {
        remove(&RegKey::predef(HKEY_CURRENT_USER));
        notify();
        Ok(())
    }
}

/// Registers CreaCore for `types`. Returns whether anything changed.
pub fn register(exe: &Path, types: &[FileType]) -> std::io::Result<bool> {
    #[cfg(windows)]
    return windows::register(exe, types);
    #[cfg(not(windows))]
    {
        let _ = (exe, types);
        Ok(false)
    }
}

pub fn unregister() -> std::io::Result<()> {
    #[cfg(windows)]
    return windows::unregister();
    #[cfg(not(windows))]
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(ext: &str) -> FileType {
        FileType { ext: ext.into(), description: String::new() }
    }

    #[test]
    fn cleans_extensions_and_refuses_programs() {
        let out = clean(&[t(".PNG"), t("png"), t("exe"), t("md"), t("a b"), t("")]);
        let exts: Vec<_> = out.iter().map(|f| f.ext.as_str()).collect();
        assert_eq!(exts, ["md", "png"]);
        assert_eq!(out[1].description, "PNG File");
    }

    #[test]
    fn picks_thumbnail_fallbacks_by_kind() {
        assert_eq!(fallback_thumbnails(Some("Image")), Some(PHOTO_THUMBNAILS));
        assert_eq!(fallback_thumbnails(Some("text")), None);
        assert_eq!(fallback_thumbnails(None), None);
    }

    #[test]
    fn reads_paths_from_arguments() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.md"), "x").unwrap();
        let found = paths_from_args(["a.md".to_string(), "--flag".into(), "missing.txt".into()], dir.path());
        assert_eq!(found, [dir.path().join("a.md").to_string_lossy().into_owned()]);
    }
}
