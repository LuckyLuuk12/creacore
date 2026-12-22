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
//! Files without a thumbnail show the icon of their type, the same one as
//! in CreaCore's explorer, drawn from its SVG into an `.ico` file.

use std::collections::HashMap;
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
    /// Name of its icon among the SVGs passed along; none shows CreaCore's own.
    #[serde(default)]
    pub icon: Option<String>,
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
        let icon = t.icon.clone().filter(|i| is_icon_name(i));
        out.push(FileType { ext, description, icon });
    }
    out.sort_by(|a, b| a.ext.cmp(&b.ext));
    out
}

/// Safe as a file name.
fn is_icon_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Name of the folder the icons are in.
pub const ICONS_FOLDER: &str = "file-icons";

/// Draws an SVG in the sizes Explorer asks for, as an `.ico` file.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn ico_from_svg(svg: &str) -> Result<Vec<u8>, String> {
    use image::codecs::ico::{IcoEncoder, IcoFrame};
    use resvg::{tiny_skia, usvg};
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default()).map_err(|e| e.to_string())?;
    let long = tree.size().width().max(tree.size().height());
    let mut frames = Vec::new();
    for size in [16u32, 24, 32, 48, 64, 96, 128, 256] {
        // Large icons stand a little free, as those of Windows do.
        let edge = if size >= 48 { size as f32 * 0.08 } else { 0.0 };
        let scale = (size as f32 - 2.0 * edge) / long;
        let (x, y) = ((size as f32 - tree.size().width() * scale) / 2.0, (size as f32 - tree.size().height() * scale) / 2.0);
        let mut pixmap = tiny_skia::Pixmap::new(size, size).ok_or("no memory")?;
        resvg::render(&tree, tiny_skia::Transform::from_scale(scale, scale).post_translate(x, y), &mut pixmap.as_mut());
        let rgba: Vec<u8> = pixmap
            .pixels()
            .iter()
            .flat_map(|p| {
                let c = p.demultiply();
                [c.red(), c.green(), c.blue(), c.alpha()]
            })
            .collect();
        frames.push(IcoFrame::as_png(&rgba, size, size, image::ExtendedColorType::Rgba8).map_err(|e| e.to_string())?);
    }
    let mut out = Vec::new();
    IcoEncoder::new(&mut out).encode_images(&frames).map_err(|e| e.to_string())?;
    Ok(out)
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
        let exts: Vec<String> = types.iter().map(|t| format!("{}:{}", t.ext, t.icon.as_deref().unwrap_or(""))).collect();
        format!("{}|{}", exe.display(), exts.join(","))
    }

    /// Whether `types` are registered just like this already.
    pub fn is_current(exe: &Path, types: &[FileType]) -> bool {
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let icons = string(&user, APP_KEY, "Icons").map(|dir| Path::new(&dir).is_dir()).unwrap_or(true);
        icons && string(&user, APP_KEY, "Registered").as_deref() == Some(signature(exe, &clean(types)).as_str())
    }

    /// Writes the icons that are used. Returns the file of each by name.
    fn write_icons(dir: &Path, types: &[FileType], svgs: &HashMap<String, String>) -> std::io::Result<HashMap<String, PathBuf>> {
        std::fs::create_dir_all(dir)?;
        let mut out = HashMap::new();
        for name in types.iter().filter_map(|t| t.icon.as_ref()) {
            if out.contains_key(name) {
                continue;
            }
            let Some(svg) = svgs.get(name).filter(|s| s.len() < 512 * 1024) else { continue };
            // One icon that cannot be drawn leaves its types with CreaCore's own.
            if let Ok(ico) = ico_from_svg(svg) {
                let file = dir.join(format!("{name}.ico"));
                std::fs::write(&file, ico)?;
                out.insert(name.clone(), file);
            }
        }
        Ok(out)
    }

    fn registered_exts(user: &RegKey) -> Vec<String> {
        user.open_subkey(format!(r"{CAPABILITIES}\FileAssociations"))
            .map(|k| k.enum_values().filter_map(Result::ok).map(|(name, _)| name.trim_start_matches('.').to_string()).collect())
            .unwrap_or_default()
    }

    pub fn register(exe: &Path, types: &[FileType], icons_dir: &Path, svgs: &HashMap<String, String>) -> std::io::Result<bool> {
        if is_current(exe, types) {
            return Ok(false);
        }
        let types = clean(types);
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let wanted = signature(exe, &types);
        remove(&user);
        let icons = write_icons(icons_dir, &types, svgs)?;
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
            let own = t.icon.as_ref().and_then(|i| icons.get(i)).map(|f| format!("\"{}\"", f.display()));
            class.create_subkey("DefaultIcon")?.0.set_value("", own.as_ref().unwrap_or(&icon))?;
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
        let (key, _) = user.create_subkey(APP_KEY)?;
        key.set_value("Icons", &icons_dir.display().to_string())?;
        key.set_value("Registered", &wanted)?;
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
        if let Some(dir) = string(user, APP_KEY, "Icons").map(PathBuf::from).filter(|d| d.is_absolute() && d.ends_with(ICONS_FOLDER)) {
            // Only what was written there.
            for file in std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "ico")) {
                let _ = std::fs::remove_file(file);
            }
            let _ = std::fs::remove_dir(&dir);
        }
        let _ = user.delete_subkey_all(APP_KEY);
    }

    pub fn unregister() -> std::io::Result<()> {
        remove(&RegKey::predef(HKEY_CURRENT_USER));
        notify();
        Ok(())
    }
}

/// Whether registering `types` would change nothing.
pub fn is_current(exe: &Path, types: &[FileType]) -> bool {
    #[cfg(windows)]
    return windows::is_current(exe, types);
    #[cfg(not(windows))]
    {
        let _ = (exe, types);
        true
    }
}

/// Registers CreaCore for `types`, with icons drawn from `svgs` (by name)
/// into `icons_dir`. Returns whether anything changed.
pub fn register(exe: &Path, types: &[FileType], icons_dir: &Path, svgs: &HashMap<String, String>) -> std::io::Result<bool> {
    #[cfg(windows)]
    return windows::register(exe, types, icons_dir, svgs);
    #[cfg(not(windows))]
    {
        let _ = (exe, types, icons_dir, svgs);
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
        FileType { ext: ext.into(), description: String::new(), icon: None }
    }

    #[test]
    fn cleans_extensions_and_refuses_programs() {
        let out = clean(&[t(".PNG"), t("png"), t("exe"), t("md"), t("a b"), t("")]);
        let exts: Vec<_> = out.iter().map(|f| f.ext.as_str()).collect();
        assert_eq!(exts, ["md", "png"]);
        assert_eq!(out[1].description, "PNG File");
    }

    #[test]
    fn draws_icons_and_refuses_paths_as_names() {
        let ico = ico_from_svg(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 8"><path fill="#f00" d="M0 0h16v8H0z"/></svg>"##).unwrap();
        let image = image::load_from_memory_with_format(&ico, image::ImageFormat::Ico).unwrap().to_rgba8();
        assert_eq!(image.dimensions(), (256, 256));
        assert_eq!(image.get_pixel(128, 128).0, [255, 0, 0, 255]);
        assert_eq!(image.get_pixel(128, 20).0[3], 0);
        assert!(ico_from_svg("no picture").is_err());
        let bad = FileType { icon: Some(r"..\x".into()), ..t("md") };
        assert_eq!(clean(&[bad])[0].icon, None);
        assert_eq!(clean(&[FileType { icon: Some("markdown_dark".into()), ..t("md") }])[0].icon.as_deref(), Some("markdown_dark"));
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
