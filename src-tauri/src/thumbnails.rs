//! Small previews of pictures and videos for the explorer. On Windows the
//! shell is asked first: File Explorer has usually made and cached a
//! thumbnail already, so it comes back in milliseconds, and it covers every
//! format with an installed thumbnail handler (HEIC, RAW, PSD, SVG, videos
//! without FFmpeg). Otherwise pictures are decoded and scaled here and
//! videos give a frame through FFmpeg. Results are PNG files cached by path,
//! size and change time, so a folder shows at once the second time.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::error::{AppError, AppResult};
use crate::util::hide_window;

/// Longest side of a thumbnail, in pixels.
pub const SIZE: u32 = 256;
/// Larger pictures are not decoded for a thumbnail.
const MAX_PICTURE: u64 = 200 * 1024 * 1024;
/// Pictures up to this size are decoded here before the shell is asked.
const SMALL_PICTURE: u64 = 1024 * 1024;

pub const PICTURES: &[&str] = &["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "ico", "tif", "tiff", "tga", "qoi", "pbm", "pgm", "ppm", "pnm"];
pub const VIDEOS: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "avi", "ogv", "wmv", "flv", "mpeg", "mpg", "3gp"];

/// Formats only the Windows shell reads (with the codec or handler installed).
pub const SHELL_ONLY: &[&str] = &["heic", "heif", "psd", "dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2", "jxl"];

/// The shell's thumbnail, on Windows.
fn shell(path: &Path) -> Option<Vec<u8>> {
    #[cfg(windows)]
    return shell::thumbnail(path);
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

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

/// A PNG thumbnail of the picture or video at `path`, from `cache` when it is
/// there. Empty when that would download the file (OneDrive and others).
pub fn thumbnail(path: &Path, cache: &Path, ffmpeg: Option<&Path>) -> AppResult<Vec<u8>> {
    let meta = std::fs::metadata(path)?;
    let cached = cache.join(cache_name(path, meta.len(), meta.modified().ok()));
    if let Ok(bytes) = std::fs::read(&cached) {
        return Ok(bytes);
    }
    if crate::project::scan::online_only(&meta) {
        // Windows may have one without the file. Not kept: a better one is possible once the file is here.
        return Ok(shell(path).unwrap_or_default());
    }
    let ext = extension(path);
    let picture_type = PICTURES.contains(&ext.as_str());
    // Small pictures decode faster here than a round trip through the shell;
    // large ones and videos come much faster from its cache.
    let own_first = picture_type && meta.len() <= SMALL_PICTURE;
    let bytes = match if own_first { picture(path).ok() } else { None } {
        Some(bytes) => bytes,
        None => match shell(path) {
            Some(bytes) => bytes,
            None if picture_type && !own_first => {
                if meta.len() > MAX_PICTURE {
                    return Err(AppError::InvalidArgument("picture too large for a thumbnail".into()));
                }
                picture(path)?
            }
            None if VIDEOS.contains(&ext.as_str()) => video(path, ffmpeg.ok_or_else(|| AppError::Command("FFmpeg is not installed".into()))?)?,
            None => return Err(AppError::InvalidArgument(format!("no thumbnail for this .{ext} file"))),
        },
    };
    let _ = std::fs::create_dir_all(cache);
    // In one step: half a file would be shown from then on.
    let _ = crate::storage::write_atomic(&cached, &bytes);
    Ok(bytes)
}

fn picture(path: &Path) -> AppResult<Vec<u8>> {
    let image = image::ImageReader::open(path)?
        .with_guessed_format()?
        .decode()
        .map_err(|e| AppError::Internal(format!("cannot read the picture: {e}")))?;
    encode(image)
}

/// Scales `image` down to the thumbnail size and writes it as a PNG. Fast
/// compression: a thumbnail is small, and encoding time is what is felt.
fn encode(image: image::DynamicImage) -> AppResult<Vec<u8>> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    let small = if image.width() > SIZE || image.height() > SIZE { image.thumbnail(SIZE, SIZE) } else { image };
    let mut out = Cursor::new(Vec::new());
    small
        .write_with_encoder(PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Sub))
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(out.into_inner())
}

/// Thumbnails from the Windows shell (`IShellItemImageFactory`), the ones
/// File Explorer shows and caches.
#[cfg(windows)]
mod shell {
    use std::cell::Cell;
    use std::path::Path;

    use windows::core::HSTRING;
    use windows::Win32::Foundation::SIZE as WinSize;
    use windows::Win32::Graphics::Gdi::{DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK, SIIGBF_THUMBNAILONLY};

    thread_local! {
        /// COM is set up once per worker thread and kept: the threads are reused.
        static COM: Cell<bool> = const { Cell::new(false) };
    }

    /// PNG bytes of the shell's thumbnail, or None when it has none (no
    /// handler for the type, or the file is gone).
    pub fn thumbnail(path: &Path) -> Option<Vec<u8>> {
        COM.with(|done| {
            if !done.get() {
                // S_FALSE (already set up) and a different apartment both still allow the calls below.
                // SAFETY: the setup of this thread; no pointers are passed.
                let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
                done.set(true);
            }
        });
        // SAFETY: COM was set up on this thread just above.
        let (width, height, mut pixels) = unsafe { bitmap(path)? };
        to_rgba(&mut pixels);
        let image = image::RgbaImage::from_raw(width, height, pixels)?;
        super::encode(image::DynamicImage::ImageRgba8(image)).ok()
    }

    /// Width, height and top-down BGRA pixels of the shell's thumbnail.
    ///
    /// # Safety
    /// COM is set up on this thread. `GetDIBits` fills `height` rows of `width`
    /// pixels, for which `buffer_size` makes room.
    unsafe fn bitmap(path: &Path) -> Option<(u32, u32, Vec<u8>)> {
        // The shell reads only backslashes.
        let name = HSTRING::from(path.to_string_lossy().replace('/', "\\"));
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&name, None).ok()?;
        let size = WinSize { cx: super::SIZE as i32, cy: super::SIZE as i32 };
        // THUMBNAILONLY: never the file type's icon; BIGGERSIZEOK: a cached larger one is fine, it is scaled here.
        let handle = factory.GetImage(size, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK).ok()?;
        let object = HGDIOBJ(handle.0);
        let mut info = BITMAP::default();
        let read = GetObjectW(object, std::mem::size_of::<BITMAP>() as i32, Some(&mut info as *mut _ as *mut _));
        let result = (|| {
            if read == 0 || info.bmWidth <= 0 || info.bmHeight == 0 {
                return None;
            }
            let (width, height) = (info.bmWidth as u32, info.bmHeight.unsigned_abs());
            let mut header = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width as i32,
                    // Negative: rows top to bottom.
                    biHeight: -(height as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; super::buffer_size(width, height)?];
            let dc = GetDC(None);
            let lines = GetDIBits(dc, handle, 0, height, Some(pixels.as_mut_ptr().cast()), &mut header, DIB_RGB_COLORS);
            ReleaseDC(None, dc);
            (lines as u32 == height).then_some((width, height, pixels))
        })();
        let _ = DeleteObject(object);
        result
    }

    /// BGRA from the shell to straight RGBA. Pictures without transparency
    /// come with alpha 0 everywhere; others are premultiplied, unless some
    /// colour is brighter than its alpha.
    pub(super) fn to_rgba(pixels: &mut [u8]) {
        let opaque = pixels.chunks_exact(4).all(|p| p[3] == 0);
        let premultiplied = !opaque && pixels.chunks_exact(4).all(|p| p[0] <= p[3] && p[1] <= p[3] && p[2] <= p[3]);
        for p in pixels.chunks_exact_mut(4) {
            p.swap(0, 2);
            if opaque {
                p[3] = 255;
            } else if premultiplied && p[3] > 0 && p[3] < 255 {
                let a = p[3] as u32;
                for c in &mut p[..3] {
                    *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
    }
}

/// Bytes for a picture of 4 bytes a pixel; nothing for one far larger than any
/// thumbnail. Windows fills all of it, so this must never come out too small.
#[cfg(windows)]
fn buffer_size(width: u32, height: u32) -> Option<usize> {
    const MOST: u64 = 256 * 1024 * 1024;
    let bytes = u64::from(width).checked_mul(u64::from(height))?.checked_mul(4)?;
    if bytes > MOST { None } else { usize::try_from(bytes).ok() }
}

/// A frame a second in (the first frame of shorter videos), scaled down.
fn video(path: &Path, ffmpeg: &Path) -> AppResult<Vec<u8>> {
    crate::video::refuse_playlist(path)?;
    let frame = |at: &str| -> AppResult<Vec<u8>> {
        let mut command = Command::new(ffmpeg);
        command
            .args(["-hide_banner", "-loglevel", "error", "-ss", at])
            .args(crate::video::LOCAL_ONLY)
            .arg("-i")
            .arg(path)
            .args(["-frames:v", "1", "-vf", &format!("scale='min({SIZE},iw)':'min({SIZE},ih)':force_original_aspect_ratio=decrease"), "-f", "image2pipe", "-vcodec", "png", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        hide_window(&mut command);
        let output = command.output()?;
        if !output.status.success() || output.stdout.is_empty() {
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

    #[cfg(windows)]
    #[test]
    fn huge_thumbnails_are_refused() {
        assert_eq!(buffer_size(256, 128), Some(131_072));
        // 2^32 bytes and a little: as a 32-bit number only the little is left.
        assert_eq!(buffer_size(32_768, 32_769), None);
        assert_eq!(buffer_size(u32::MAX, u32::MAX), None);
    }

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

    #[cfg(windows)]
    #[test]
    fn reads_shell_pixels() {
        // Opaque: alpha 0 everywhere becomes 255, BGR becomes RGB.
        let mut opaque = vec![10, 20, 30, 0, 1, 2, 3, 0];
        shell::to_rgba(&mut opaque);
        assert_eq!(opaque, vec![30, 20, 10, 255, 3, 2, 1, 255]);
        // Premultiplied half-transparent white.
        let mut half = vec![128, 128, 128, 128, 0, 0, 0, 0];
        shell::to_rgba(&mut half);
        assert_eq!(&half[..4], &[255, 255, 255, 128]);
    }
}
