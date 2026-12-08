//! Conversion handlers. Each handler declares the edges it can convert
//! (with a cost, lower is preferred) and performs one step.
//!
//! Built-in handlers need nothing installed. External ones are used when
//! their program is found: FFmpeg (audio, video, some images), ImageMagick
//! (images, including SVG, HEIC and PSD), Pandoc (documents) and LibreOffice
//! (office formats and PDF export).

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::error::{AppError, AppResult};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HandlerId {
    Image,
    Data,
    Text,
    Ffmpeg,
    Magick,
    Pandoc,
    Office,
}

impl HandlerId {
    pub fn label(self) -> &'static str {
        match self {
            HandlerId::Image => "Built-in images",
            HandlerId::Data => "Built-in data (JSON, YAML, TOML, CSV)",
            HandlerId::Text => "Built-in text and Markdown",
            HandlerId::Ffmpeg => "FFmpeg",
            HandlerId::Magick => "ImageMagick",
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
}

const RASTER: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "qoi", "pnm"];
const AUDIO: &[&str] = &["mp3", "wav", "flac", "ogg", "opus", "aac", "m4a", "aiff"];
const VIDEO: &[&str] = &["mp4", "mkv", "webm", "mov", "avi"];
const FFMPEG_IMAGES: &[&str] = &["png", "jpeg", "bmp", "webp", "tiff", "gif"];
const MAGICK_IN: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "pnm", "svg", "heic", "avif", "psd", "pdf"];
const MAGICK_OUT: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff", "ico", "tga", "pnm", "avif", "pdf"];
const PANDOC_IN: &[&str] = &["md", "html", "docx", "odt", "epub", "tex", "rst", "txt"];
const PANDOC_OUT: &[&str] = &["md", "html", "docx", "odt", "rtf", "epub", "tex", "rst", "txt"];
const OFFICE_TEXT_IN: &[&str] = &["doc", "docx", "odt", "rtf", "txt", "html"];
const OFFICE_TEXT_OUT: &[&str] = &["pdf", "docx", "odt", "rtf", "doc"];
const OFFICE_SHEET: &[&str] = &["xls", "xlsx", "ods", "csv"];
const OFFICE_SLIDES: &[&str] = &["ppt", "pptx", "odp"];

fn all_pairs(out: &mut Vec<Edge>, from: &[&'static str], to: &[&'static str], cost: u32, handler: HandlerId) {
    for &a in from {
        for &b in to {
            if a != b {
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
    pub pandoc: Option<PathBuf>,
    pub office: Option<PathBuf>,
}

impl Programs {
    pub fn detect() -> Self {
        let find = |name: &str| which::which(name).ok();
        let office = find("soffice").or_else(|| {
            [r"C:\Program Files\LibreOffice\program\soffice.exe", r"C:\Program Files (x86)\LibreOffice\program\soffice.exe", "/Applications/LibreOffice.app/Contents/MacOS/soffice"]
                .iter()
                .map(PathBuf::from)
                .find(|p| p.exists())
        });
        Self { ffmpeg: find("ffmpeg"), magick: find("magick"), pandoc: find("pandoc"), office }
    }

    pub fn tools(&self) -> Vec<Tool> {
        let builtin = |id| Tool { id, label: id.label(), program: None, available: true, hint: "Included" };
        let external = |id: HandlerId, p: &Option<PathBuf>, hint| Tool {
            id,
            label: id.label(),
            program: p.as_ref().map(|p| p.display().to_string()),
            available: p.is_some(),
            hint,
        };
        vec![
            builtin(HandlerId::Image),
            builtin(HandlerId::Data),
            builtin(HandlerId::Text),
            external(HandlerId::Ffmpeg, &self.ffmpeg, "Audio and video. Install from ffmpeg.org or with winget install ffmpeg."),
            external(HandlerId::Magick, &self.magick, "SVG, HEIC, PSD and PDF pages. Install from imagemagick.org."),
            external(HandlerId::Pandoc, &self.pandoc, "Documents such as Markdown, Word and EPUB. Install from pandoc.org."),
            external(HandlerId::Office, &self.office, "Office files and PDF export. Install LibreOffice."),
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
        if self.ffmpeg.is_some() {
            all_pairs(&mut e, AUDIO, AUDIO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, VIDEO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, AUDIO, 1, HandlerId::Ffmpeg);
            all_pairs(&mut e, VIDEO, &["gif"], 2, HandlerId::Ffmpeg);
            all_pairs(&mut e, &["gif"], &["mp4", "webm"], 2, HandlerId::Ffmpeg);
            all_pairs(&mut e, FFMPEG_IMAGES, FFMPEG_IMAGES, 3, HandlerId::Ffmpeg);
        }
        if self.magick.is_some() {
            all_pairs(&mut e, MAGICK_IN, MAGICK_OUT, 2, HandlerId::Magick);
        }
        if self.pandoc.is_some() {
            all_pairs(&mut e, PANDOC_IN, PANDOC_OUT, 2, HandlerId::Pandoc);
        }
        if self.office.is_some() {
            all_pairs(&mut e, OFFICE_TEXT_IN, OFFICE_TEXT_OUT, 3, HandlerId::Office);
            all_pairs(&mut e, OFFICE_SHEET, &["xlsx", "ods", "csv", "pdf"], 3, HandlerId::Office);
            all_pairs(&mut e, OFFICE_SLIDES, &["pptx", "odp", "pdf"], 3, HandlerId::Office);
        }
        e
    }

    /// Converts `input` (format `from`) into `output` (format `to`).
    pub fn run(&self, handler: HandlerId, input: &Path, from: &str, output: &Path, to: &str) -> AppResult<()> {
        match handler {
            HandlerId::Image => builtin_image(input, output, to),
            HandlerId::Data => builtin_data(input, from, output, to),
            HandlerId::Text => builtin_text(input, from, output, to),
            HandlerId::Ffmpeg => {
                let program = self.ffmpeg.as_ref().ok_or_else(|| missing("FFmpeg"))?;
                let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into(), "-y".into(), "-i".into(), path_arg(input)];
                if VIDEO.contains(&from) && AUDIO.contains(&to) {
                    args.push("-vn".into());
                }
                args.push(path_arg(output));
                external(program, &args)
            }
            HandlerId::Magick => {
                let program = self.magick.as_ref().ok_or_else(|| missing("ImageMagick"))?;
                // Only the first page of a PDF or layered file.
                let source = if matches!(from, "pdf" | "psd") { format!("{}[0]", path_arg(input)) } else { path_arg(input) };
                let mut args = vec![source];
                if to == "ico" {
                    args.extend(["-resize".into(), "256x256>".into()]);
                }
                args.push(path_arg(output));
                external(program, &args)
            }
            HandlerId::Pandoc => {
                let program = self.pandoc.as_ref().ok_or_else(|| missing("Pandoc"))?;
                let reader = pandoc_name(from);
                let writer = pandoc_name(to);
                let args = vec![
                    "-f".into(),
                    reader.into(),
                    "-t".into(),
                    writer.into(),
                    "-s".into(),
                    "-o".into(),
                    path_arg(output),
                    path_arg(input),
                ];
                external(program, &args)
            }
            HandlerId::Office => {
                let program = self.office.as_ref().ok_or_else(|| missing("LibreOffice"))?;
                let outdir = tempfile::tempdir()?;
                let args = vec![
                    "--headless".into(),
                    "--convert-to".into(),
                    to.into(),
                    "--outdir".into(),
                    path_arg(outdir.path()),
                    path_arg(input),
                ];
                external(program, &args)?;
                let stem = input.file_stem().unwrap_or_default();
                let produced = outdir.path().join(stem).with_extension(to);
                if !produced.exists() {
                    return Err(AppError::Command("LibreOffice did not produce an output file".into()));
                }
                std::fs::copy(&produced, output)?;
                Ok(())
            }
        }
    }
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
        other => other,
    }
}

fn external(program: &Path, args: &[String]) -> AppResult<()> {
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let output = command.output()?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let message = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("failed").trim().to_string();
        Err(AppError::Command(format!("{}: {message}", program.file_stem().unwrap_or_default().to_string_lossy())))
    }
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
        _ => return Err(AppError::InvalidArgument(format!("cannot convert {from} to {to} as text"))),
    };
    std::fs::write(output, result)?;
    Ok(())
}
