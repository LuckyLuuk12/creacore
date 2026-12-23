//! Image files for the image editor. Formats the webview decodes itself
//! are passed through unchanged; others are decoded here and sent as PNG.
//! Edited images arrive as PNG and are written in the format of the file.

use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::ImageFormat;
use tauri::ipc::{InvokeBody, Request, Response};

use crate::error::{AppError, AppResult};

const MAX_IMAGE_FILE: u64 = 512 * 1024 * 1024;

/// Extensions the webview displays without help.
const NATIVE: &[&str] = &["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "ico", "svg", "avif"];

fn extension(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}

/// Bytes of an image the webview can display.
pub fn read_displayable(path: &Path, magick: impl FnOnce() -> Option<PathBuf>) -> AppResult<Vec<u8>> {
    if crate::photo::SYSTEM.contains(&extension(path).as_str()) && !crate::photo::shown_by_webview() {
        let Some((archive, inner)) = crate::project::archive::inside(path) else {
            return crate::photo::decode(path, magick().as_deref());
        };
        // Its decoders want a file.
        let copy = tempfile::Builder::new().suffix(&format!(".{}", extension(path))).tempfile()?;
        std::fs::write(copy.path(), crate::project::archive::read(&archive, &inner)?)?;
        return crate::photo::decode(copy.path(), magick().as_deref());
    }
    let size = crate::project::archive::size_of(path)?;
    if size > MAX_IMAGE_FILE {
        return Err(AppError::InvalidArgument(format!("image is too large to open ({size} bytes)")));
    }
    let bytes = crate::project::archive::read_path(path)?;
    if NATIVE.contains(&extension(path).as_str()) || crate::photo::SYSTEM.contains(&extension(path).as_str()) {
        return Ok(bytes);
    }
    // Some formats (TGA) have no signature, so the extension decides first.
    let decoded = match ImageFormat::from_extension(extension(path)) {
        Some(format) => image::load_from_memory_with_format(&bytes, format).or_else(|_| image::load_from_memory(&bytes)),
        None => image::load_from_memory(&bytes),
    };
    let image = decoded.map_err(|e| AppError::InvalidArgument(format!("cannot decode image: {e}")))?;
    let mut out = Cursor::new(Vec::new());
    image
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|e| AppError::Internal(format!("cannot encode preview: {e}")))?;
    Ok(out.into_inner())
}

/// Writes PNG bytes to `path` in the format its extension names.
pub fn write_from_png(path: &Path, png: &[u8]) -> AppResult<()> {
    let ext = extension(path);
    if ext == "png" {
        return super::files::write_file(path, png);
    }
    let format = ImageFormat::from_extension(&ext).ok_or_else(|| AppError::InvalidArgument(format!("cannot save images as .{ext}")))?;
    let image = image::load_from_memory_with_format(png, ImageFormat::Png).map_err(|e| AppError::InvalidArgument(format!("invalid image data: {e}")))?;
    // Formats without an alpha channel get RGB; ICO is limited to 256 pixels.
    let image = match format {
        ImageFormat::Jpeg | ImageFormat::Pnm => image::DynamicImage::ImageRgb8(image.to_rgb8()),
        ImageFormat::Ico if image.width() > 256 || image.height() > 256 => image.thumbnail(256, 256),
        _ => image,
    };
    let mut out = Cursor::new(Vec::new());
    image.write_to(&mut out, format).map_err(|e| AppError::Internal(format!("cannot encode .{ext}: {e}")))?;
    super::files::write_file(path, &out.into_inner())
}

/// Decodes a `%XX`-encoded header value (paths are sent URI-encoded).
pub(crate) fn percent_decode(value: &str) -> AppResult<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| AppError::InvalidArgument("bad path header".into()))?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| AppError::InvalidArgument("bad path header".into()))?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| AppError::InvalidArgument("bad path header".into()))
}

#[tauri::command]
pub async fn image_read(path: String, converter: tauri::State<'_, std::sync::Arc<crate::convert::Converter>>) -> AppResult<Response> {
    let converter = converter.inner().clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || read_displayable(&PathBuf::from(path), || converter.programs(false).magick))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
    Ok(Response::new(bytes))
}

/// Body: PNG bytes. Header `x-path`: the URI-encoded target path.
#[tauri::command]
pub async fn image_write(request: Request<'_>) -> AppResult<()> {
    let InvokeBody::Raw(png) = request.body() else {
        return Err(AppError::InvalidArgument("expected image bytes".into()));
    };
    let header = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::InvalidArgument("missing path".into()))?;
    let path = PathBuf::from(percent_decode(header)?);
    let png = png.clone();
    tauri::async_runtime::spawn_blocking(move || write_from_png(&path, &png))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_paths() {
        assert_eq!(percent_decode("C%3A%5CUsers%5Cn%C3%A9%20x.png").unwrap(), "C:\\Users\\né x.png");
    }

    #[test]
    fn writes_other_formats_from_png() {
        let dir = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(4, 3, image::Rgba([10, 20, 30, 255]));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img).write_to(&mut png, ImageFormat::Png).unwrap();
        let target = dir.path().join("out.jpg");
        write_from_png(&target, png.get_ref()).unwrap();
        let back = image::open(&target).unwrap();
        assert_eq!((back.width(), back.height()), (4, 3));
        let tga = dir.path().join("out.tga");
        write_from_png(&tga, png.get_ref()).unwrap();
        assert_eq!(read_displayable(&tga, || None).unwrap()[..4], [0x89, b'P', b'N', b'G']);
    }
}
