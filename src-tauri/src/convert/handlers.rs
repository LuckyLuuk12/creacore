//! Conversion handlers. Each handler declares the edges it can convert
//! (with a cost, lower is preferred) and performs one step.
//!
//! Built-in handlers need nothing installed (images, SVG rendering, PDF
//! output, data and text). External ones are used when
//! their program is found: FFmpeg (audio, video, some images), ImageMagick
//! (images, including SVG, HEIC and PSD), Pandoc (documents) and LibreOffice
//! (office formats and PDF export).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::util::{hide_window, Locked};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HandlerId {
    Image,
    Data,
    Text,
    Pdf,
    Svg,
    Ffmpeg,
    Magick,
    Ghostscript,
    Pandoc,
    Office,
}

impl HandlerId {
    pub fn label(self) -> &'static str {
        match self {
            HandlerId::Image => "Built-in images",
            HandlerId::Data => "Built-in data (JSON, YAML, TOML, CSV)",
            HandlerId::Text => "Built-in text and Markdown",
            HandlerId::Pdf => "Built-in PDF writer",
            HandlerId::Svg => "Built-in SVG",
            HandlerId::Ffmpeg => "FFmpeg",
            HandlerId::Magick => "ImageMagick",
            HandlerId::Ghostscript => "Ghostscript",
            HandlerId::Pandoc => "Pandoc",
            HandlerId::Office => "LibreOffice",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Edge {
    pub from: &'static str,
    pub to: &'static str,
    pub cost: u32,
    pub handler: HandlerId,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub id: HandlerId,
    pub label: &'static str,
    pub program: Option<String>,
    pub available: bool,
    pub hint: &'static str,
    /// Package that installs the program (winget on Windows), when it can be installed from the app.
    pub package: Option<&'static str>,
    /// Command that installs it by hand on this system.
    pub install_command: Option<String>,
}

const RASTER: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "qoi", "pnm"];
const AUDIO: &[&str] = &["mp3", "wav", "flac", "ogg", "opus", "aac", "m4a", "aiff", "wma", "ac3", "mka", "caf"];
const VIDEO: &[&str] = &["mp4", "mkv", "webm", "mov", "avi", "wmv", "flv", "mpeg", "ts", "3gp", "ogv"];
const FFMPEG_IMAGES: &[&str] = &["png", "jpeg", "bmp", "webp", "tiff", "gif"];
/// Still images ffmpeg turns into a short video, and video frames it writes.
const FFMPEG_STILLS: &[&str] = &["png", "jpeg", "bmp", "webp"];
/// Formats that lose information when written. Routes through them cost
/// more, so a lossless chain wins when there is one (as in p2r3/convert).
const LOSSY: &[&str] = &["jpeg", "gif", "avif", "mp3", "ogg", "opus", "aac", "m4a", "mp4", "mkv", "webm", "mov", "avi", "txt"];
/// Seconds of video made from a still image.
const STILL_SECONDS: &str = "5";
const MAGICK_IN: &[&str] = &[
    "png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "pnm", "qoi", "svg", "heic", "avif", "psd", "jxl", "jp2", "dds", "exr", "hdr", "pcx", "xcf", "raw",
];
const MAGICK_OUT: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "pnm", "qoi", "avif", "psd", "jxl", "jp2", "dds", "exr", "hdr", "pcx", "pdf"];
/// ImageMagick reads these through Ghostscript.
const GHOSTSCRIPT_IN: &[&str] = &["pdf", "eps"];
const PANDOC_IN: &[&str] = &["md", "html", "docx", "odt", "epub", "tex", "rst", "txt", "rtf", "org", "wiki", "textile", "typ", "ipynb", "fb2", "csv"];
const PANDOC_OUT: &[&str] = &["md", "html", "docx", "odt", "rtf", "epub", "tex", "rst", "txt", "org", "wiki", "adoc", "textile", "typ", "ipynb", "fb2", "pptx"];
const OFFICE_TEXT_IN: &[&str] = &["doc", "docx", "odt", "rtf", "txt", "html"];
const OFFICE_TEXT_OUT: &[&str] = &["pdf", "docx", "odt", "rtf", "doc", "html", "epub"];
const OFFICE_SHEET: &[&str] = &["xls", "xlsx", "ods", "csv"];
const OFFICE_SLIDES: &[&str] = &["ppt", "pptx", "odp"];

/// Adds an edge for every pair. Costs are doubled so that writing a lossy
/// format can add one without outweighing a cheaper handler.
fn all_pairs(out: &mut Vec<Edge>, from: &[&'static str], to: &[&'static str], cost: u32, handler: HandlerId) {
    for &a in from {
        for &b in to {
            if a != b {
                let cost = cost * 2 + u32::from(LOSSY.contains(&b));
                out.push(Edge { from: a, to: b, cost, handler });
            }
        }
    }
}

/// Programs found on this machine, by handler.
#[derive(Default, Clone)]
pub struct Programs {
    pub ffmpeg: Option<PathBuf>,
    pub magick: Option<PathBuf>,
    pub ghostscript: Option<PathBuf>,
    pub pandoc: Option<PathBuf>,
    pub office: Option<PathBuf>,
}

/// Folders searched besides this process's PATH: the PATH as stored now
/// (a tool installed after the app started is found without a restart),
/// winget's links, and where the installers put the tools.
fn search_path() -> std::ffi::OsString {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    #[cfg(windows)]
    {
        dirs.extend(stored_windows_path());
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
        if let Some(local) = env("LOCALAPPDATA") {
            dirs.push(local.join(r"Microsoft\WinGet\Links"));
            dirs.push(local.join("Pandoc"));
        }
        for root in [env("ProgramFiles"), env("ProgramFiles(x86)")].into_iter().flatten() {
            dirs.push(root.join("Pandoc"));
            dirs.push(root.join(r"LibreOffice\program"));
            // Versioned folders such as ImageMagick-7.1.2-Q16-HDRI and gs\gs10.05.1\bin, newest first.
            for (parent, prefix, sub) in [(root.clone(), "ImageMagick", ""), (root.join("gs"), "gs", "bin")] {
                let mut found: Vec<PathBuf> = std::fs::read_dir(&parent)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .filter(|e| e.file_name().to_string_lossy().starts_with(prefix))
                    .map(|e| e.path().join(sub))
                    .collect();
                found.sort();
                dirs.extend(found.into_iter().rev());
            }
        }
    }
    #[cfg(not(windows))]
    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/Applications/LibreOffice.app/Contents/MacOS"].map(PathBuf::from));
    std::env::join_paths(dirs.into_iter().filter(|d| d.is_dir())).unwrap_or_default()
}

/// The user and system PATH from the registry, with variables expanded.
#[cfg(windows)]
fn stored_windows_path() -> Vec<PathBuf> {
    use winreg::{enums::*, RegKey};
    let read = |root: winreg::HKEY, key: &str| -> Option<String> { RegKey::predef(root).open_subkey(key).ok()?.get_value::<String, _>("Path").ok() };
    let expand = |s: String| -> String {
        let mut out = s.clone();
        for (k, v) in std::env::vars() {
            out = out.replace(&format!("%{k}%"), &v).replace(&format!("%{}%", k.to_uppercase()), &v);
        }
        out
    };
    [read(HKEY_CURRENT_USER, "Environment"), read(HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment")]
        .into_iter()
        .flatten()
        .flat_map(|p| std::env::split_paths(&expand(p)).collect::<Vec<_>>())
        .collect()
}

/// Whether winget is there to install tools from the app.
pub fn has_winget() -> bool {
    cfg!(windows) && which::which("winget").is_ok()
}

impl Programs {
    pub fn detect() -> Self {
        let paths = search_path();
        let cwd = std::env::current_dir().unwrap_or_default();
        let find = |names: &[&str]| names.iter().find_map(|n| which::which_in(n, Some(&paths), &cwd).ok());
        Self {
            ffmpeg: find(&["ffmpeg"]),
            magick: find(&["magick"]),
            ghostscript: find(&["gswin64c", "gswin32c", "gs"]),
            pandoc: find(&["pandoc"]),
            office: find(&["soffice"]),
        }
    }

    pub fn tools(&self) -> Vec<Tool> {
        let builtin = |id| Tool { id, label: id.label(), program: None, available: true, hint: "Included", package: None, install_command: None };
        let winget = has_winget();
        let external = |id: HandlerId, p: &Option<PathBuf>, hint| {
            let (package, command) = install_info(id);
            Tool {
                id,
                label: id.label(),
                program: p.as_ref().map(|p| p.display().to_string()),
                available: p.is_some(),
                hint,
                package: package.filter(|_| winget),
                install_command: command,
            }
        };
        vec![
            builtin(HandlerId::Image),
            builtin(HandlerId::Data),
            builtin(HandlerId::Text),
            builtin(HandlerId::Pdf),
            builtin(HandlerId::Svg),
            external(HandlerId::Ffmpeg, &self.ffmpeg, "Audio and video. Install from ffmpeg.org or with winget install ffmpeg."),
            external(HandlerId::Magick, &self.magick, "HEIC, AVIF, PSD, JPEG XL, camera RAW, EXR and about 100 more image formats."),
            external(HandlerId::Ghostscript, &self.ghostscript, "Lets ImageMagick read PDF pages, EPS and Illustrator files."),
            external(HandlerId::Pandoc, &self.pandoc, "Documents: Markdown, Word, EPUB, LaTeX, Org, Typst, notebooks and more."),
            external(HandlerId::Office, &self.office, "Word, Excel and PowerPoint files, and PDF export of documents."),
        ]
    }

    pub fn edges(&self) -> Vec<Edge> {
        let mut e = Vec::new();
        all_pairs(&mut e, RASTER, RASTER, 1, HandlerId::Image);
        all_pairs(&mut e, &["json", "yaml", "toml"], &["json", "yaml", "toml"], 1, HandlerId::Data);
        all_pairs(&mut e, &["csv"], &["json"], 1, HandlerId::Data);
        all_pairs(&mut e, &["json"], &["csv"], 1, HandlerId::Data);
        all_pairs(&mut e, &["md"], &["html", "txt"], 1, HandlerId::Text);
        all_pairs(&mut e, &["txt"], &["md", "html"], 1, HandlerId::Text);
        all_pairs(&mut e, &["html"], &["txt"], 1, HandlerId::Text);
        all_pairs(&mut e, &["csv", "json", "yaml", "toml"], &["txt"], 1, HandlerId::Text);
        all_pairs(&mut e, RASTER, &["pdf"], 2, HandlerId::Pdf);
        // Plain text in a PDF is a last resort: Pandoc or LibreOffice lay documents out properly.
        all_pairs(&mut e, &["txt"], &["pdf"], 4, HandlerId::Pdf);
        all_pairs(&mut e, &["svg"], &["png"], 1, HandlerId::Svg);
        // An SVG that embeds the picture: it opens anywhere SVG does, but is not traced.
        all_pairs(&mut e, RASTER, &["svg"], 3, HandlerId::Svg);
        if self.ffmpeg.is_some() {
            all_pairs(&mut e, AUDIO, AUDIO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, VIDEO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, AUDIO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, &["gif"], 2, HandlerId::Ffmpeg);
            all_pairs(&mut e, &["gif"], &["mp4", "webm"], 3, HandlerId::Ffmpeg);
            all_pairs(&mut e, FFMPEG_IMAGES, FFMPEG_IMAGES, 3, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, FFMPEG_STILLS, 2, HandlerId::Ffmpeg);
            all_pairs(&mut e, FFMPEG_STILLS, &["mp4", "webm"], 3, HandlerId::Ffmpeg);
        }
        if self.magick.is_some() {
            all_pairs(&mut e, MAGICK_IN, MAGICK_OUT, 2, HandlerId::Magick);
            if self.ghostscript.is_some() {
                all_pairs(&mut e, GHOSTSCRIPT_IN, MAGICK_OUT, 2, HandlerId::Magick);
            }
        }
        if self.pandoc.is_some() {
            all_pairs(&mut e, PANDOC_IN, PANDOC_OUT, 2, HandlerId::Pandoc);
        }
        if self.office.is_some() {
            all_pairs(&mut e, OFFICE_TEXT_IN, OFFICE_TEXT_OUT, 3, HandlerId::Office);
            all_pairs(&mut e, OFFICE_SHEET, &["xlsx", "ods", "csv", "pdf"], 3, HandlerId::Office);
            all_pairs(&mut e, OFFICE_SLIDES, &["pptx", "odp", "pdf"], 3, HandlerId::Office);
            // The first page of a PDF through LibreOffice Draw, when ImageMagick cannot read PDFs.
            all_pairs(&mut e, &["pdf"], &["png"], 4, HandlerId::Office);
        }
        e
    }

    /// Converts `input` (format `from`) into `output` (format `to`).
    pub fn run(&self, handler: HandlerId, input: &Path, from: &str, output: &Path, to: &str) -> AppResult<()> {
        match handler {
            HandlerId::Image => builtin_image(input, output, to),
            HandlerId::Data => builtin_data(input, from, output, to),
            HandlerId::Text => builtin_text(input, from, output, to),
            HandlerId::Pdf => builtin_pdf(input, from, output),
            HandlerId::Svg => builtin_svg(input, from, output),
            HandlerId::Ffmpeg => {
                let program = self.ffmpeg.as_ref().ok_or_else(|| missing("FFmpeg"))?;
                let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into()];
                let still = FFMPEG_STILLS.contains(&from) && VIDEO.contains(&to);
                if still {
                    args.extend(["-loop".into(), "1".into()]);
                }
                crate::video::refuse_playlist(input)?;
                args.extend(crate::video::LOCAL_ONLY.map(String::from));
                args.extend(["-i".into(), path_arg(input)]);
                let to_audio = VIDEO.contains(&from) && AUDIO.contains(&to);
                if to_audio {
                    args.extend(["-map".into(), "0:a:0".into(), "-vn".into()]);
                }
                if still {
                    args.extend(["-t".into(), STILL_SECONDS.into()]);
                }
                if VIDEO.contains(&from) && FFMPEG_STILLS.contains(&to) {
                    // The first frame.
                    args.extend(["-frames:v".into(), "1".into(), "-update".into(), "1".into()]);
                } else if !VIDEO.contains(&from) && matches!(to, "mp4" | "mov" | "mkv") {
                    // H.264 players need even sizes and 4:2:0 colour.
                    args.extend(["-vf".into(), "scale=trunc(iw/2)*2:trunc(ih/2)*2".into(), "-pix_fmt".into(), "yuv420p".into()]);
                }
                if to == "3gp" {
                    // 3GP's default H.263 takes only a few fixed frame sizes; H.264 takes any even size.
                    args.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:a", "aac"].map(String::from));
                }
                args.push(path_arg(output));
                // No limit: a long film takes hours, and nothing else waits for it.
                external(program, &args, None).map_err(|e| match e {
                    AppError::Command(m) if to_audio && m.contains("matches no streams") => AppError::Command("the video has no audio track".into()),
                    other => other,
                })
            }
            HandlerId::Ghostscript => Err(AppError::Command("Ghostscript is used through ImageMagick".into())),
            HandlerId::Magick => {
                let program = self.magick.as_ref().ok_or_else(|| missing("ImageMagick"))?;
                // Only the first page of a PDF or layered file.
                let page = if matches!(from, "pdf" | "eps" | "psd" | "xcf") { "[0]" } else { "" };
                // The format is named, so a "png" is not taken for one of the formats that are scripts (MVG, MSL).
                let source = format!("{}:{}{page}", magick_name(input, from), path_arg(&std::path::absolute(input)?));
                let mut args = Vec::new();
                if matches!(from, "pdf" | "eps") {
                    // Render pages at 150 dpi instead of 72.
                    args.extend(["-density".into(), "150".into()]);
                }
                args.push(source);
                if matches!(from, "psd" | "xcf") {
                    args.push("-flatten".into());
                }
                if to == "ico" {
                    args.extend(["-resize".into(), "256x256>".into()]);
                }
                args.push(path_arg(output));
                external(program, &args, Some(LONGEST))
            }
            HandlerId::Pandoc => {
                let program = self.pandoc.as_ref().ok_or_else(|| missing("Pandoc"))?;
                // Pandoc has no plain text reader; text is read as Markdown.
                let reader = if from == "txt" { "markdown" } else { pandoc_name(from) };
                let writer = pandoc_name(to);
                pandoc(program, input, reader, output, writer)
            }
            HandlerId::Office => {
                let program = self.office.as_ref().ok_or_else(|| missing("LibreOffice"))?;
                let outdir = tempfile::tempdir()?;
                // LibreOffice takes one task at a time per profile.
                static ONE_AT_A_TIME: std::sync::Mutex<()> = std::sync::Mutex::new(());
                let _guard = ONE_AT_A_TIME.locked();
                let args = vec![
                    format!("-env:UserInstallation={}", office_profile()?),
                    "--headless".into(),
                    "--convert-to".into(),
                    to.into(),
                    "--outdir".into(),
                    path_arg(outdir.path()),
                    path_arg(input),
                ];
                external(program, &args, Some(LONGEST))?;
                // Not `with_extension`: that would cut `report.v2` down to `report`.
                let produced = outdir.path().join(format!("{}.{to}", input.file_stem().unwrap_or_default().to_string_lossy()));
                if !produced.exists() {
                    return Err(AppError::Command("LibreOffice did not produce an output file".into()));
                }
                std::fs::copy(&produced, output)?;
                Ok(())
            }
        }
    }
}

/// How ImageMagick calls the format of a file.
fn magick_name(input: &Path, from: &str) -> String {
    match input.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref() {
        Some("hif" | "heif") => "heic".into(),
        Some("jfif" | "jpe") => "jpeg".into(),
        Some(ext) if ext.len() < 6 && ext.chars().all(|c| c.is_ascii_alphanumeric()) && !matches!(ext, "msl" | "mvg" | "txt") => ext.into(),
        _ => from.into(),
    }
}

static OFFICE_PROFILE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Where LibreOffice keeps its settings when CreaCore runs it.
pub fn set_office_profile(folder: PathBuf) {
    let _ = OFFICE_PROFILE.set(folder);
}

/// A profile of our own with macros off and nothing loaded from other places,
/// whatever the person's own LibreOffice allows. As an address.
fn office_profile() -> AppResult<String> {
    let folder = OFFICE_PROFILE.get_or_init(|| tempfile::Builder::new().prefix("creacore-office").tempdir().map(|d| d.keep()).unwrap_or_else(|_| std::env::temp_dir().join("creacore-office")));
    let user = folder.join("user");
    std::fs::create_dir_all(&user)?;
    let set = |name: &str, value: &str| format!("<item oor:path=\"/org.openoffice.Office.Common/Security/Scripting\"><prop oor:name=\"{name}\" oor:op=\"fuse\"><value>{value}</value></prop></item>\n");
    let settings = [("MacroSecurityLevel", "3"), ("DisableMacrosExecution", "true"), ("DisableActiveContent", "true"), ("BlockUntrustedRefererLinks", "true"), ("DisablePythonRuntime", "true")];
    let text = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<oor:items xmlns:oor=\"http://openoffice.org/2001/registry\" xmlns:xs=\"http://www.w3.org/2001/XMLSchema\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">\n{}</oor:items>\n",
        settings.map(|(name, value)| set(name, value)).concat()
    );
    // Written every time: nothing else is kept in it.
    std::fs::write(user.join("registrymodifications.xcu"), text)?;
    let address = tauri::Url::from_directory_path(folder).map_err(|_| AppError::Internal("no folder for LibreOffice".into()))?;
    Ok(address.as_str().trim_end_matches('/').to_string())
}

fn missing(name: &str) -> AppError {
    AppError::Command(format!("{name} is not installed"))
}

fn path_arg(p: &Path) -> String {
    p.display().to_string()
}

fn pandoc_name(format: &str) -> &str {
    match format {
        "md" => "markdown",
        "txt" => "plain",
        "tex" => "latex",
        "wiki" => "mediawiki",
        "adoc" => "asciidoc",
        "typ" => "typst",
        other => other,
    }
}

/// The winget package of a tool, and the command that installs it by hand.
fn install_info(id: HandlerId) -> (Option<&'static str>, Option<String>) {
    let package = match id {
        HandlerId::Ffmpeg => "Gyan.FFmpeg",
        HandlerId::Magick => "ImageMagick.ImageMagick",
        HandlerId::Pandoc => "JohnMacFarlane.Pandoc",
        HandlerId::Office => "TheDocumentFoundation.LibreOffice",
        // Not on winget: the download page.
        HandlerId::Ghostscript if cfg!(windows) => return (None, Some("https://ghostscript.com/releases/gsdnld.html".into())),
        HandlerId::Ghostscript => "",
        _ => return (None, None),
    };
    let command = if cfg!(windows) {
        format!("winget install --id {package} -e")
    } else {
        let (brew, apt) = match id {
            HandlerId::Ffmpeg => ("ffmpeg", "ffmpeg"),
            HandlerId::Magick => ("imagemagick", "imagemagick"),
            HandlerId::Ghostscript => ("ghostscript", "ghostscript"),
            HandlerId::Pandoc => ("pandoc", "pandoc"),
            _ => ("--cask libreoffice", "libreoffice"),
        };
        if cfg!(target_os = "macos") { format!("brew install {brew}") } else { format!("sudo apt install {apt}") }
    };
    (Some(package), Some(command))
}

/// Installs a tool with winget in a console window the user can follow
/// (and answer, when an installer asks), and waits until it is done.
pub fn install(id: HandlerId) -> AppResult<()> {
    let Some(package) = install_info(id).0.filter(|p| !p.is_empty()) else {
        return Err(AppError::InvalidArgument(format!("{} cannot be installed from here", id.label())));
    };
    if !has_winget() {
        return Err(AppError::Command("winget is not available; install the tool by hand".into()));
    }
    let mut command = Command::new("winget");
    command.args(["install", "--id", package, "-e", "--source", "winget"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NEW_CONSOLE
        command.creation_flags(0x0000_0010);
    }
    let status = command.status()?;
    // winget exits with a code when the package is already installed; detection decides what counts.
    if !status.success() && Programs::detect().tools().iter().all(|t| t.id != id || !t.available) {
        return Err(AppError::Command(format!("winget could not install {} (exit code {})", id.label(), status.code().unwrap_or(-1))));
    }
    Ok(())
}

/// How long a program may take for a document or picture. One that hangs would keep all later ones waiting.
const LONGEST: Duration = Duration::from_secs(10 * 60);

/// Runs a program to its end, or stops it with everything it started after `limit`.
fn external(program: &Path, args: &[String], limit: Option<Duration>) -> AppResult<()> {
    use crate::assistant::run::{kill_tree, own_group};
    let name = program.file_stem().unwrap_or_default().to_string_lossy();
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    hide_window(&mut command);
    own_group(&mut command);
    let mut child = command.spawn()?;
    let mut pipe = child.stderr.take();
    let stderr = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let kept = stderr.clone();
    let errors = std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        while let Some(Ok(n @ 1..)) = pipe.as_mut().map(|p| p.read(&mut buffer)) {
            kept.locked().extend_from_slice(&buffer[..n]);
        }
    });
    let began = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if limit.is_some_and(|limit| began.elapsed() > limit) {
            kill_tree(&mut child);
            let _ = child.wait();
            return Err(AppError::Command(format!("{name} did not finish and was stopped")));
        }
        // Small conversions take a moment, so look often at first.
        std::thread::sleep(if began.elapsed() < Duration::from_secs(1) { Duration::from_millis(5) } else { Duration::from_millis(50) });
    };
    // Something it left running can hold on to the output: what is there by now is enough.
    let ended = Instant::now();
    while !errors.is_finished() && ended.elapsed() < Duration::from_secs(2) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let stderr = std::mem::take(&mut *stderr.locked());
    if status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&stderr);
        // The last line, unless an earlier one names the cause (ffmpeg ends with a generic "Error opening output files").
        let lines: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        let message = lines.iter().find(|l| l.contains("matches no streams")).or(lines.last()).copied().unwrap_or("failed").to_string();
        Err(AppError::Command(format!("{name}: {message}")))
    }
}

/// What Pandoc writes with the pictures in it.
const HOLDS_PICTURES: &[&str] = &["docx", "odt", "rtf", "epub", "fb2", "pptx"];

/// Pandoc in its sandbox: a document can name any file (`\input`, `.. include::`,
/// a picture), also on another computer, and it would be read into the result.
/// The sandbox also keeps pictures beside a document out, so those are put in
/// the document before the last step.
fn pandoc(program: &Path, input: &Path, reader: &str, output: &Path, writer: &str) -> AppResult<()> {
    let run = |input: &Path, reader: &str, output: &Path, writer: &str| {
        let args = ["--sandbox", "-f", reader, "-t", writer, "-s", "-o"].map(String::from).into_iter().chain([path_arg(output), path_arg(input)]).collect::<Vec<_>>();
        external(program, &args, Some(LONGEST)).map_err(|error| {
            let old = error.to_string().contains("--sandbox");
            if old { AppError::Command("Pandoc 2.15 or newer is needed; this one cannot be kept from reading other files".into()) } else { error }
        })
    };
    // Other formats have their pictures in them, which only comes along in one step.
    let names_pictures = matches!(reader, "markdown" | "html" | "latex" | "rst" | "org" | "mediawiki" | "textile" | "typst");
    if !HOLDS_PICTURES.contains(&writer) || !names_pictures {
        return run(input, reader, output, writer);
    }
    let work = tempfile::tempdir()?;
    let between = work.path().join("document.json");
    run(input, reader, &between, "json")?;
    // Too deep for our reader: then without pictures.
    if let Ok(mut document) = serde_json::from_slice::<serde_json::Value>(&std::fs::read(&between)?) {
        let mut room = 200 * 1024 * 1024;
        put_pictures_in(&mut document, input.parent(), &mut room);
        std::fs::write(&between, document.to_string())?;
    }
    run(&between, "json", output, writer)
}

/// Replaces the pictures of a Pandoc document with what is in them, or with
/// their description when they are not in the folder. `room`: bytes that still fit.
fn put_pictures_in(value: &mut serde_json::Value, folder: Option<&Path>, room: &mut u64) {
    use serde_json::{json, Value};
    if value["t"] == "Image" {
        // Attributes, description, [address, title]
        let address = value["c"][2][0].as_str().unwrap_or_default().to_string();
        if address.starts_with("data:") {
            return;
        }
        match folder.and_then(|folder| picture_beside(folder, &address, room)) {
            Some(data) => value["c"][2][0] = Value::String(data),
            None => *value = json!({ "t": "Span", "c": [["", [], []], value["c"][1].take()] }),
        }
        return;
    }
    match value {
        Value::Array(list) => list.iter_mut().for_each(|v| put_pictures_in(v, folder, room)),
        Value::Object(map) => map.values_mut().for_each(|v| put_pictures_in(v, folder, room)),
        _ => {}
    }
}

/// A picture in the folder of a document (or below it), as a data address.
fn picture_beside(folder: &Path, address: &str, room: &mut u64) -> Option<String> {
    use base64::Engine;
    use std::path::Component;
    let name = crate::commands::images::percent_decode(address).ok()?;
    let inside = Path::new(&name).components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    let file = folder.join(&name);
    let kind = crate::media::mime_of(&file);
    if !inside || !kind.starts_with("image/") {
        return None;
    }
    let size = std::fs::metadata(&file).ok().filter(|m| m.is_file())?.len();
    *room = room.checked_sub(size)?;
    Some(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(&file).ok()?)))
}

fn builtin_image(input: &Path, output: &Path, to: &str) -> AppResult<()> {
    let image = image::ImageReader::open(input)?
        .with_guessed_format()?
        .decode()
        .map_err(|e| AppError::Command(format!("could not read the image: {e}")))?;
    let image = match to {
        // These encoders have no alpha channel.
        "jpeg" | "pnm" => image::DynamicImage::ImageRgb8(image.to_rgb8()),
        "ico" if image.width() > 256 || image.height() > 256 => image.thumbnail(256, 256),
        _ => image,
    };
    let format = match to {
        "png" => image::ImageFormat::Png,
        "jpeg" => image::ImageFormat::Jpeg,
        "gif" => image::ImageFormat::Gif,
        "bmp" => image::ImageFormat::Bmp,
        "webp" => image::ImageFormat::WebP,
        "tiff" => image::ImageFormat::Tiff,
        "ico" => image::ImageFormat::Ico,
        "tga" => image::ImageFormat::Tga,
        "qoi" => image::ImageFormat::Qoi,
        "pnm" => image::ImageFormat::Pnm,
        other => return Err(AppError::InvalidArgument(format!("cannot write {other} images"))),
    };
    image.save_with_format(output, format).map_err(|e| AppError::Command(format!("could not write the image: {e}")))
}

fn parse_value(text: &str, from: &str) -> AppResult<serde_json::Value> {
    let bad = |e: String| AppError::Command(format!("could not read {from}: {e}"));
    match from {
        "json" => serde_json::from_str(text).map_err(|e| bad(e.to_string())),
        "yaml" => serde_yaml_ng::from_str(text).map_err(|e| bad(e.to_string())),
        "toml" => toml::from_str(text).map_err(|e| bad(e.to_string())),
        "csv" => {
            let mut reader = csv::Reader::from_reader(text.as_bytes());
            let headers = reader.headers().map_err(|e| bad(e.to_string()))?.clone();
            let mut rows = Vec::new();
            for record in reader.records() {
                let record = record.map_err(|e| bad(e.to_string()))?;
                let row: serde_json::Map<String, serde_json::Value> =
                    headers.iter().zip(record.iter()).map(|(h, v)| (h.to_string(), serde_json::Value::String(v.to_string()))).collect();
                rows.push(serde_json::Value::Object(row));
            }
            Ok(serde_json::Value::Array(rows))
        }
        other => Err(AppError::InvalidArgument(format!("cannot read {other} as data"))),
    }
}

fn write_value(value: &serde_json::Value, to: &str) -> AppResult<String> {
    let bad = |e: String| AppError::Command(format!("could not write {to}: {e}"));
    match to {
        "json" => serde_json::to_string_pretty(value).map_err(|e| bad(e.to_string())),
        "yaml" => serde_yaml_ng::to_string(value).map_err(|e| bad(e.to_string())),
        "toml" => toml::to_string_pretty(value).map_err(|e| bad(format!("{e} (TOML needs a table at the top level)"))),
        "csv" => {
            let rows = value.as_array().ok_or_else(|| bad("CSV needs an array of objects".into()))?;
            let mut headers: Vec<String> = Vec::new();
            for row in rows {
                for key in row.as_object().ok_or_else(|| bad("CSV needs an array of objects".into()))?.keys() {
                    if !headers.contains(key) {
                        headers.push(key.clone());
                    }
                }
            }
            let mut writer = csv::Writer::from_writer(Vec::new());
            writer.write_record(&headers).map_err(|e| bad(e.to_string()))?;
            for row in rows {
                let fields: Vec<String> = headers
                    .iter()
                    .map(|h| match row.get(h) {
                        None | Some(serde_json::Value::Null) => String::new(),
                        Some(serde_json::Value::String(s)) => s.clone(),
                        Some(other) => other.to_string(),
                    })
                    .collect();
                writer.write_record(&fields).map_err(|e| bad(e.to_string()))?;
            }
            String::from_utf8(writer.into_inner().map_err(|e| bad(e.to_string()))?).map_err(|e| bad(e.to_string()))
        }
        other => Err(AppError::InvalidArgument(format!("cannot write {other} as data"))),
    }
}

fn builtin_data(input: &Path, from: &str, output: &Path, to: &str) -> AppResult<()> {
    let text = std::fs::read_to_string(input)?;
    let value = parse_value(&text, from)?;
    std::fs::write(output, write_value(&value, to)?)?;
    Ok(())
}

fn builtin_pdf(input: &Path, from: &str, output: &Path) -> AppResult<()> {
    let pdf = if from == "txt" {
        super::pdf::from_text(&std::fs::read_to_string(input)?)
    } else {
        let image = image::ImageReader::open(input)?
            .with_guessed_format()?
            .decode()
            .map_err(|e| AppError::Command(format!("could not read the image: {e}")))?;
        super::pdf::from_image(&image).map_err(|e| AppError::Command(format!("could not write the PDF: {e}")))?
    };
    std::fs::write(output, pdf)?;
    Ok(())
}

/// Pictures that an SVG names are read from its own folder and below only.
/// Any other path could be a file of someone else's choice, or another
/// computer, where Windows signs in by itself (docs/decisions/0065).
pub(crate) fn images_beside(folder: Option<&Path>) -> resvg::usvg::ImageHrefResolver<'static> {
    use resvg::usvg::{ImageHrefResolver, Options};
    let folder = folder.map(Path::to_path_buf);
    let read = ImageHrefResolver::default_string_resolver();
    ImageHrefResolver {
        resolve_data: ImageHrefResolver::default_data_resolver(),
        resolve_string: Box::new(move |href, _, resolvers| {
            use std::path::Component;
            let inside = Path::new(href).components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
            let options = Options { resources_dir: Some(folder.clone()?), ..Options::default() };
            inside.then(|| read(href, &options, resolvers)).flatten()
        }),
    }
}

/// Renders an SVG to PNG at its own size (at least 512 pixels on the long
/// side, so icons stay sharp), or wraps a picture in an SVG.
fn builtin_svg(input: &Path, from: &str, output: &Path) -> AppResult<()> {
    use base64::Engine;
    use resvg::{tiny_skia, usvg};
    if from != "svg" {
        let image = image::ImageReader::open(input)?
            .with_guessed_format()?
            .decode()
            .map_err(|e| AppError::Command(format!("could not read the image: {e}")))?;
        let mut png = std::io::Cursor::new(Vec::new());
        image.write_to(&mut png, image::ImageFormat::Png).map_err(|e| AppError::Command(e.to_string()))?;
        let data = base64::engine::general_purpose::STANDARD.encode(png.into_inner());
        let (w, h) = (image.width(), image.height());
        let svg = format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\">\n  <image width=\"{w}\" height=\"{h}\" href=\"data:image/png;base64,{data}\"/>\n</svg>\n"
        );
        std::fs::write(output, svg)?;
        return Ok(());
    }
    let fonts = usvg::FontdbResolver::system();
    let resolvers = usvg::Resolvers { font: &fonts, image_href: images_beside(input.parent()) };
    let tree = usvg::Tree::from_data(&std::fs::read(input)?, &usvg::Options::default(), &resolvers).map_err(|e| AppError::Command(format!("could not read the SVG: {e}")))?;
    let size = tree.size();
    let scale = drawing_scale(size.width(), size.height());
    let (w, h) = ((size.width() * scale).ceil() as u32, (size.height() * scale).ceil() as u32);
    let mut pixmap = tiny_skia::Pixmap::new(w.max(1), h.max(1)).ok_or_else(|| AppError::Command("the SVG is too large to render".into()))?;
    resvg::render(&tree, tiny_skia::Transform::from_scale(scale, scale), &mut pixmap.as_mut());
    pixmap.save_png(output).map_err(|e| AppError::Command(format!("could not write the image: {e}")))
}

/// How much larger or smaller an SVG is drawn than it says: small ones larger,
/// and none beyond what fits in memory, since a failed allocation ends the app.
fn drawing_scale(width: f32, height: f32) -> f32 {
    const MOST_PIXELS: f32 = 8192.0 * 8192.0;
    const LONGEST_SIDE: f32 = 32_768.0;
    let longest = width.max(height);
    // Two roots: the product of both sides could be too large for the number.
    let fits = (MOST_PIXELS.sqrt() / (width.sqrt() * height.sqrt())).min(LONGEST_SIDE / longest);
    (512.0 / longest).clamp(1.0, 8.0).min(fits)
}

/// Visible text of an HTML page: no tags, scripts or styles; block ends become line breaks.
fn html_to_text(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let end = rest.find('>').map_or(rest.len(), |i| i + 1);
        let tag = rest[..end].to_ascii_lowercase();
        rest = &rest[end..];
        let name: String = tag.trim_start_matches(['<', '/']).chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
        if !tag.starts_with("</") && matches!(name.as_str(), "script" | "style" | "head" | "title") {
            let close = format!("</{name}");
            let skip = rest.to_ascii_lowercase().find(&close).unwrap_or(rest.len());
            rest = &rest[skip..];
            continue;
        }
        if matches!(name.as_str(), "br" | "p" | "div" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "pre" | "blockquote" | "table" | "ul" | "ol") {
            out.push('\n');
        }
    }
    out.push_str(rest);
    let text = out.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    let mut lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    lines.dedup_by(|a, b| a.is_empty() && b.is_empty());
    lines.join("\n").trim().to_string() + "\n"
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn builtin_text(input: &Path, from: &str, output: &Path, to: &str) -> AppResult<()> {
    let text = std::fs::read_to_string(input)?;
    let title = escape_html(&input.file_stem().unwrap_or_default().to_string_lossy());
    let page = |body: String| format!("<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<title>{title}</title>\n</head>\n<body>\n{body}</body>\n</html>\n");
    let result = match (from, to) {
        ("md", "html") => {
            let mut body = String::new();
            pulldown_cmark::html::push_html(&mut body, pulldown_cmark::Parser::new_ext(&text, pulldown_cmark::Options::all()));
            page(body)
        }
        ("txt", "html") => page(format!("<pre>{}</pre>\n", escape_html(&text))),
        // Markdown is readable as text, and text is valid Markdown.
        ("md", "txt") | ("txt", "md") => text,
        ("html", "txt") => html_to_text(&text),
        // Data files are text already.
        ("csv" | "json" | "yaml" | "toml", "txt") => text,
        _ => return Err(AppError::InvalidArgument(format!("cannot convert {from} to {to} as text"))),
    };
    std::fs::write(output, result)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_that_hangs_is_stopped() {
        let (program, args) = if cfg!(windows) { ("ping", vec!["-n", "60", "127.0.0.1"]) } else { ("sleep", vec!["60"]) };
        let args: Vec<String> = args.into_iter().map(String::from).collect();
        let began = Instant::now();
        let error = external(Path::new(program), &args, Some(Duration::from_millis(200))).unwrap_err();
        assert!(error.to_string().contains("was stopped") && began.elapsed() < Duration::from_secs(20), "{error}");
    }

    #[test]
    fn documents_get_pictures_of_their_own_folder_only() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("in");
        std::fs::create_dir_all(folder.join("my pictures")).unwrap();
        std::fs::write(dir.path().join("out.png"), "x").unwrap();
        std::fs::write(folder.join("my pictures/a.png"), "abc").unwrap();
        std::fs::write(folder.join("notes.txt"), "secret").unwrap();
        let picture = |address: &str| json!({ "t": "Image", "c": [["", [], []], [{ "t": "Str", "c": "about" }], [address, ""]] });
        let after = |address: &str, mut room: u64| {
            let mut document = json!({ "blocks": [{ "t": "Para", "c": [picture(address)] }] });
            put_pictures_in(&mut document, Some(&folder), &mut room);
            document["blocks"][0]["c"][0].clone()
        };
        assert_eq!(after("my%20pictures/a.png", 100)["c"][2][0], "data:image/png;base64,YWJj");
        assert_eq!(after("data:image/png;base64,AA==", 100), picture("data:image/png;base64,AA=="));
        let absolute = dir.path().join("out.png").display().to_string();
        for address in ["../out.png", &absolute, "//server/share/a.png", "https://example.com/a.png", "notes.txt", "gone.png"] {
            assert_eq!(after(address, 100), json!({ "t": "Span", "c": [["", [], []], [{ "t": "Str", "c": "about" }]] }), "{address}");
        }
        assert_eq!(after("my%20pictures/a.png", 2)["t"], "Span", "too large");
    }

    #[test]
    #[ignore = "needs Pandoc"]
    fn pandoc_reads_nothing_else() {
        let program = Programs::detect().pandoc.unwrap();
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("in");
        std::fs::create_dir(&folder).unwrap();
        for file in [folder.join("a.png"), dir.path().join("out.png")] {
            image::RgbaImage::from_pixel(4, 4, image::Rgba([255, 0, 0, 255])).save(file).unwrap();
        }
        std::fs::write(dir.path().join("secret.tex"), "SECRET").unwrap();
        let (tex, md) = (folder.join("a.tex"), folder.join("a.md"));
        std::fs::write(&tex, "\\input{../secret}\nhello").unwrap();
        std::fs::write(&md, "![one](a.png)\n\n![two](../out.png)\n").unwrap();
        let text = dir.path().join("a.txt");
        pandoc(&program, &tex, "latex", &text, "plain").unwrap();
        let text = std::fs::read_to_string(text).unwrap();
        assert!(text.contains("hello") && !text.contains("SECRET"), "{text}");
        for writer in ["docx", "epub", "odt", "pptx"] {
            let output = dir.path().join(format!("a.{writer}"));
            pandoc(&program, &md, "markdown", &output, writer).unwrap();
            let mut zip = zip::ZipArchive::new(std::fs::File::open(&output).unwrap()).unwrap();
            let pictures = (0..zip.len()).filter(|&i| zip.by_index(i).unwrap().name().unwrap().ends_with(".png")).count();
            assert_eq!(pictures, 1, "{writer}");
        }
    }

    #[test]
    fn a_huge_svg_is_drawn_smaller() {
        for (width, height) in [(500_000.0, 500_000.0), (1e9, 1.0), (1e30, 1e30), (9000.0, 9000.0)] {
            let scale = drawing_scale(width, height);
            let (w, h) = ((width * scale).ceil().max(1.0), (height * scale).ceil().max(1.0));
            assert!(w * h < 70e6 && w.max(h) <= 32_769.0, "{width} x {height} becomes {w} x {h}");
        }
        assert_eq!((drawing_scale(64.0, 32.0), drawing_scale(2000.0, 1000.0)), (8.0, 1.0));
    }

    #[test]
    fn an_svg_reads_pictures_of_its_own_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("in");
        std::fs::create_dir_all(folder.join("sub")).unwrap();
        for file in [dir.path().join("red.png"), folder.join("sub/red.png")] {
            image::RgbaImage::from_pixel(4, 4, image::Rgba([255, 0, 0, 255])).save(file).unwrap();
        }
        let draw = |content: String| {
            let (svg, png) = (folder.join("a.svg"), folder.join("a.png"));
            std::fs::write(&svg, format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">{content}</svg>"#)).unwrap();
            builtin_svg(&svg, "svg", &png).unwrap();
            image::open(&png).unwrap().to_rgba8().pixels().any(|p| p[3] > 0)
        };
        let drawn = |href: &str| draw(format!(r#"<image width="64" height="64" href="{href}"/>"#));
        assert!(drawn("sub/red.png"));
        assert!(!drawn("../red.png"));
        assert!(!drawn(&dir.path().join("red.png").display().to_string()));
        assert!(!drawn("//localhost/share/red.png"));
        #[cfg(windows)] // Other test machines may have no fonts.
        assert!(draw(r#"<text x="4" y="40" font-size="30">Hi</text>"#.into()));
    }

    #[test]
    fn names_the_format_of_a_picture() {
        assert_eq!(magick_name(Path::new("C:\\a\\msl:x.PNG"), "png"), "png");
        assert_eq!(magick_name(Path::new("a.heif"), "heic"), "heic");
        assert_eq!(magick_name(Path::new("a.msl"), "png"), "png");
        assert_eq!(magick_name(Path::new("a"), "psd"), "psd");
    }

    /// A program that leaves another one running with its output still open.
    #[test]
    fn does_not_wait_for_what_a_program_leaves_running() {
        let began = Instant::now();
        #[cfg(windows)]
        let (program, args) = ("cmd.exe", ["/d", "/c", "echo why 1>&2 & start /b ping -n 9 127.0.0.1 & exit 3"]);
        #[cfg(unix)]
        let (program, args) = ("/bin/sh", ["-e", "-c", "echo why >&2; sleep 8 & exit 3"]);
        let error = external(Path::new(program), &args.map(String::from), None).unwrap_err().to_string();
        assert!(error.contains("why"), "{error}");
        assert!(began.elapsed() < Duration::from_secs(6), "{:?}", began.elapsed());
    }

    #[test]
    fn office_runs_without_macros() {
        let address = office_profile().unwrap();
        assert!(address.starts_with("file:///") && !address.contains(' '));
        let settings = std::fs::read_to_string(OFFICE_PROFILE.get().unwrap().join("user/registrymodifications.xcu")).unwrap();
        assert!(settings.contains("\"DisableMacrosExecution\" oor:op=\"fuse\"><value>true"));
    }

    /// `CC_HOSTILE` is a folder of files that try to run or read something.
    #[test]
    #[ignore = "needs LibreOffice, ImageMagick and FFmpeg"]
    fn hostile_files_do_nothing() {
        let folder = PathBuf::from(std::env::var("CC_HOSTILE").unwrap());
        let programs = Programs::detect();
        let out = tempfile::tempdir().unwrap();
        for (handler, name, from, to) in [
            (HandlerId::Office, "macro.fodt", "odt", "pdf"),
            (HandlerId::Magick, "script.png", "png", "jpeg"),
            (HandlerId::Magick, "real.png", "png", "jpeg"),
            (HandlerId::Ffmpeg, "list.mp4", "mp4", "mp3"),
            (HandlerId::Ffmpeg, "list2.mp4", "mp4", "mp3"),
        ] {
            let result = programs.run(handler, &folder.join(name), from, &out.path().join(format!("{name}.{to}")), to);
            println!("{name}: {result:?}");
            assert_eq!(result.is_ok(), matches!(name, "macro.fodt" | "real.png"), "{name}");
        }
    }
}
