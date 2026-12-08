//! Catalog of file formats known to the converter.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Format {
    pub id: &'static str,
    pub label: &'static str,
    pub category: &'static str,
    /// The first extension is used for output files.
    pub extensions: &'static [&'static str],
}

const fn f(id: &'static str, label: &'static str, category: &'static str, extensions: &'static [&'static str]) -> Format {
    Format { id, label, category, extensions }
}

pub const FORMATS: &[Format] = &[
    // Images
    f("png", "PNG image", "Image", &["png"]),
    f("jpeg", "JPEG image", "Image", &["jpg", "jpeg", "jfif"]),
    f("gif", "GIF image", "Image", &["gif"]),
    f("bmp", "Bitmap image", "Image", &["bmp"]),
    f("webp", "WebP image", "Image", &["webp"]),
    f("tiff", "TIFF image", "Image", &["tiff", "tif"]),
    f("ico", "Icon", "Image", &["ico"]),
    f("tga", "Targa image", "Image", &["tga"]),
    f("qoi", "QOI image", "Image", &["qoi"]),
    f("pnm", "Netpbm image", "Image", &["ppm", "pgm", "pbm", "pnm"]),
    f("svg", "SVG drawing", "Image", &["svg"]),
    f("heic", "HEIC image", "Image", &["heic", "heif"]),
    f("avif", "AVIF image", "Image", &["avif"]),
    f("psd", "Photoshop document", "Image", &["psd"]),
    // Audio
    f("mp3", "MP3 audio", "Audio", &["mp3"]),
    f("wav", "WAV audio", "Audio", &["wav"]),
    f("flac", "FLAC audio", "Audio", &["flac"]),
    f("ogg", "Ogg Vorbis audio", "Audio", &["ogg", "oga"]),
    f("opus", "Opus audio", "Audio", &["opus"]),
    f("aac", "AAC audio", "Audio", &["aac"]),
    f("m4a", "M4A audio", "Audio", &["m4a"]),
    f("aiff", "AIFF audio", "Audio", &["aiff", "aif"]),
    // Video
    f("mp4", "MP4 video", "Video", &["mp4", "m4v"]),
    f("mkv", "Matroska video", "Video", &["mkv"]),
    f("webm", "WebM video", "Video", &["webm"]),
    f("mov", "QuickTime video", "Video", &["mov"]),
    f("avi", "AVI video", "Video", &["avi"]),
    // Documents
    f("pdf", "PDF document", "Document", &["pdf"]),
    f("docx", "Word document", "Document", &["docx"]),
    f("doc", "Word 97 document", "Document", &["doc"]),
    f("odt", "OpenDocument text", "Document", &["odt"]),
    f("rtf", "Rich Text", "Document", &["rtf"]),
    f("epub", "EPUB book", "Document", &["epub"]),
    f("md", "Markdown", "Document", &["md", "markdown"]),
    f("html", "HTML page", "Document", &["html", "htm"]),
    f("txt", "Plain text", "Document", &["txt"]),
    f("tex", "LaTeX", "Document", &["tex"]),
    f("rst", "reStructuredText", "Document", &["rst"]),
    // Spreadsheets and slides
    f("xlsx", "Excel workbook", "Spreadsheet", &["xlsx"]),
    f("xls", "Excel 97 workbook", "Spreadsheet", &["xls"]),
    f("ods", "OpenDocument spreadsheet", "Spreadsheet", &["ods"]),
    f("csv", "CSV table", "Spreadsheet", &["csv"]),
    f("pptx", "PowerPoint presentation", "Presentation", &["pptx"]),
    f("ppt", "PowerPoint 97 presentation", "Presentation", &["ppt"]),
    f("odp", "OpenDocument presentation", "Presentation", &["odp"]),
    // Data
    f("json", "JSON", "Data", &["json"]),
    f("yaml", "YAML", "Data", &["yaml", "yml"]),
    f("toml", "TOML", "Data", &["toml"]),
];

pub fn by_id(id: &str) -> Option<&'static Format> {
    FORMATS.iter().find(|f| f.id == id)
}

/// Format of a file name, from its extension (case-insensitive).
pub fn from_extension(ext: &str) -> Option<&'static Format> {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    FORMATS.iter().find(|f| f.extensions.contains(&ext.as_str()))
}

pub fn from_path(path: &std::path::Path) -> Option<&'static Format> {
    path.extension().and_then(|e| e.to_str()).and_then(from_extension)
}
