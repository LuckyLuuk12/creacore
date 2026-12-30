//! Photos that neither the webview nor the `image` crate reads (HEIC, JPEG
//! XL): decoded by the system. No decoder is shipped for them: HEIC is
//! covered by patents, and the systems have one.

use std::path::Path;

use crate::error::{AppError, AppResult};

/// Formats that are left to the system.
pub const SYSTEM: &[&str] = &["heic", "heif", "hif", "jxl"];

/// Whether the webview shows these by itself: Apple's does.
pub const fn shown_by_webview() -> bool {
    cfg!(any(target_os = "macos", target_os = "ios"))
}

/// The photo as a PNG.
pub fn decode(path: &Path, magick: Option<&Path>) -> AppResult<Vec<u8>> {
    #[cfg(windows)]
    let first = wic::decode(path);
    #[cfg(not(windows))]
    let first: Result<Vec<u8>, String> = Err(String::new());
    let error = match first {
        Ok(png) => return Ok(png),
        Err(error) => error,
    };
    if let Some(png) = magick.and_then(|m| with_magick(m, path)) {
        return Ok(png);
    }
    log::info!("{} not decoded by the system: {error}", path.display());
    Err(AppError::Command(if cfg!(windows) {
        "Windows cannot read this photo yet. Install \"HEIF Image Extensions\" and \"HEVC Video Extensions\" (or \"JPEG XL Image Extension\") from the Microsoft Store, or ImageMagick".into()
    } else {
        "This system cannot read this photo. Install ImageMagick to open it".into()
    }))
}

fn with_magick(magick: &Path, path: &Path) -> Option<Vec<u8>> {
    let mut command = std::process::Command::new(magick);
    // The name must not be taken for a format or an option (`msl:...`, `-x`).
    let mut source = std::ffi::OsString::from(format!("{}:", path.extension()?.to_str()?.to_ascii_lowercase().replace("hif", "heic").replace("heif", "heic")));
    source.push(std::path::absolute(path).ok()?);
    source.push("[0]");
    command.arg(source).arg("-auto-orient").arg("png:-").stdin(std::process::Stdio::null());
    crate::util::hide_window(&mut command);
    let out = command.output().ok()?;
    (out.status.success() && out.stdout.starts_with(b"\x89PNG")).then_some(out.stdout)
}

/// The Windows Imaging Component, with the codecs that are installed.
#[cfg(windows)]
mod wic {
    use std::path::Path;

    use windows::core::HSTRING;
    use windows::Win32::Foundation::GENERIC_READ;
    use windows::Win32::Graphics::Imaging::{CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory, WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};

    /// More pixels than any camera makes.
    const MOST: u64 = 400_000_000;

    pub fn decode(path: &Path) -> Result<Vec<u8>, String> {
        // SAFETY: `read` asks nothing of its caller but a thread, which may have COM set up in any way.
        let (width, height, pixels) = unsafe { read(path) }.map_err(|e| e.to_string())?.ok_or("too large")?;
        let image = image::RgbaImage::from_raw(width, height, pixels).ok_or("unexpected size")?;
        super::encode(image::DynamicImage::ImageRgba8(image))
    }

    /// # Safety
    /// Not from inside a call of COM that waits for this thread. `CopyPixels` gets
    /// slices, which carry the length that Windows may fill.
    unsafe fn read(path: &Path) -> windows::core::Result<Option<(u32, u32, Vec<u8>)>> {
        // Already set up on this thread is fine, in whichever way.
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let name = HSTRING::from(path.to_string_lossy().replace('/', "\\"));
        let decoder = factory.CreateDecoderFromFilename(&name, None, GENERIC_READ, WICDecodeMetadataCacheOnDemand)?;
        let frame = decoder.GetFrame(0)?;
        let converter = factory.CreateFormatConverter()?;
        converter.Initialize(&frame, &GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, None, 0.0, WICBitmapPaletteTypeCustom)?;
        let (mut width, mut height) = (0, 0);
        converter.GetSize(&mut width, &mut height)?;
        if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MOST {
            return Ok(None);
        }
        let mut pixels = vec![0u8; width as usize * height as usize * 4];
        // In strips: the size of one call is 32 bits.
        let stride = width * 4;
        for (row, strip) in pixels.chunks_mut(stride as usize * 256).enumerate() {
            let y = row as i32 * 256;
            let rows = strip.len() as i32 / stride as i32;
            let area = windows::Win32::Graphics::Imaging::WICRect { X: 0, Y: y, Width: width as i32, Height: rows };
            converter.CopyPixels(&area, stride, strip)?;
        }
        Ok(Some((width, height, pixels)))
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn reads_with_the_system() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("a.png");
            let mut image = image::RgbaImage::from_pixel(5, 600, image::Rgba([10, 20, 30, 255]));
            image.put_pixel(4, 599, image::Rgba([200, 100, 50, 255]));
            image.save(&path).unwrap();
            let back = image::load_from_memory(&super::decode(&path).unwrap()).unwrap().to_rgba8();
            assert_eq!(back, image);
            std::fs::write(dir.path().join("b.heic"), b"nothing").unwrap();
            assert!(super::decode(&dir.path().join("b.heic")).is_err());
        }
    }
}

#[cfg(windows)]
fn encode(image: image::DynamicImage) -> Result<Vec<u8>, String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    let mut out = std::io::Cursor::new(Vec::new());
    // Only on its way to the webview: quick rather than small.
    image.write_with_encoder(PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Sub)).map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}
