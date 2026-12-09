//! Small previews of pictures and videos for the explorer: pictures are
//! decoded and scaled here, videos give a frame through FFmpeg. Results are
//! PNG files cached by path, size and change time, so a folder shows at
//! once the second time.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::error::{AppError, AppResult};

/// Longest side of a thumbnail, in pixels.
pub const SIZE: u32 = 256;
/// Larger pictures are not decoded for a thumbnail.
const MAX_PICTURE: u64 = 200 * 1024 * 1024;

pub const PICTURES: &[&str] = &["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "ico", "tif", "tiff", "tga", "qoi", "pbm", "pgm", "ppm", "pnm"];
pub const VIDEOS: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "avi", "ogv", "wmv", "flv", "mpeg", "mpg", "3gp"];

fn extension(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase()
}

/// Cache file name for a file in its current state.
pub fn cache_name(path: &Path, len: u64, modified: Option<std::time::SystemTime>) -> String {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    len.hash(&mut hasher);
    modified.hash(&mut hasher);
    SIZE.hash(&mut hasher);
    format!("{:016x}.png", hasher.finish())
}

/// A PNG thumbnail of the picture or video at `path`, from `cache` when it is there.
pub fn thumbnail(path: &Path, cache: &Path, ffmpeg: Option<&Path>) -> AppResult<Vec<u8>> {
    let meta = std::fs::metadata(path)?;
    let cached = cache.join(cache_name(path, meta.len(), meta.modified().ok()));
    if let Ok(bytes) = std::fs::read(&cached) {
        return Ok(bytes);
    }
    let ext = extension(path);
    let bytes = if PICTURES.contains(&ext.as_str()) {
        if meta.len() > MAX_PICTURE {
            return Err(AppError::InvalidArgument("picture too large for a thumbnail".into()));
        }
        picture(path)?
    } else if VIDEOS.contains(&ext.as_str()) {
        video(path, ffmpeg.ok_or_else(|| AppError::Command("FFmpeg is not installed".into()))?)?
    } else {
        return Err(AppError::InvalidArgument(format!("no thumbnails for .{ext} files")));
    };
    let _ = std::fs::create_dir_all(cache);
    let _ = std::fs::write(&cached, &bytes);
    Ok(bytes)
}

fn picture(path: &Path) -> AppResult<Vec<u8>> {
    let image = image::ImageReader::open(path)?
        .with_guessed_format()?
        .decode()
        .map_err(|e| AppError::Internal(format!("cannot read the picture: {e}")))?;
    let small = if image.width() > SIZE || image.height() > SIZE { image.thumbnail(SIZE, SIZE) } else { image };
    let mut out = Cursor::new(Vec::new());
    small.write_to(&mut out, image::ImageFormat::Png).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(out.into_inner())
}

/// A frame a second in (the first frame of shorter videos), scaled down.
fn video(path: &Path, ffmpeg: &Path) -> AppResult<Vec<u8>> {
    let frame = |at: &str| -> AppResult<Vec<u8>> {
        let mut command = Command::new(ffmpeg);
        command
            .args(["-hide_banner", "-loglevel", "error", "-ss", at, "-i"])
            .arg(path)
            .args(["-frames:v", "1", "-vf", &format!("scale='min({SIZE},iw)':'min({SIZE},ih)':force_original_aspect_ratio=decrease"), "-f", "image2pipe", "-vcodec", "png", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        crate::video::hide_window(&mut command);
        let output = command.output()?;
        if output.stdout.is_empty() {
            return Err(AppError::Command("FFmpeg gave no frame".into()));
        }
        Ok(output.stdout)
    };
    frame("1").or_else(|_| frame("0"))
}

/// Folder of cached thumbnails.
pub fn cache_dir(base: PathBuf) -> PathBuf {
    base.join("thumbnails")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_pictures_and_caches_them() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("big.bmp");
        image::RgbImage::from_pixel(1000, 500, image::Rgb([200, 10, 10])).save(&file).unwrap();
        let cache = dir.path().join("cache");
        let bytes = thumbnail(&file, &cache, None).unwrap();
        let small = image::load_from_memory(&bytes).unwrap();
        assert_eq!((small.width(), small.height()), (256, 128));
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(thumbnail(&file, &cache, None).unwrap(), bytes);
        assert!(thumbnail(&dir.path().join("x.txt"), &cache, None).is_err());
    }
}
