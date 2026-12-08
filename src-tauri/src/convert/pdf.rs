//! A minimal PDF writer for the built-in handlers: one image per page, or
//! plain text in a monospaced font on A4 pages. No external tools needed.

use std::io::Write;

/// Points per CSS pixel (96 per inch on screen, 72 in PDF).
const PX: f32 = 0.75;
const A4: (f32, f32) = (595.0, 842.0);
const MARGIN: f32 = 56.0;
const FONT_SIZE: f32 = 10.0;
const LINE_HEIGHT: f32 = 12.5;
/// Courier glyphs are 0.6 em wide.
const CHAR_WIDTH: f32 = FONT_SIZE * 0.6;

/// Joins numbered objects (1-based, in order) into a PDF file whose first object is the catalog.
fn assemble(objects: &[Vec<u8>]) -> Vec<u8> {
    let mut out: Vec<u8> = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut offsets = Vec::with_capacity(objects.len());
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        let _ = write!(out, "{} 0 obj\n", i + 1);
        out.extend_from_slice(body);
        out.extend_from_slice(b"\nendobj\n");
    }
    let xref = out.len();
    let _ = write!(out, "xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
    for offset in offsets {
        let _ = write!(out, "{offset:010} 00000 n \n");
    }
    let _ = write!(out, "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1);
    out
}

fn stream(dict: &str, data: &[u8]) -> Vec<u8> {
    let mut body = format!("<< {dict} /Length {} >>\nstream\n", data.len()).into_bytes();
    body.extend_from_slice(data);
    body.extend_from_slice(b"\nendstream");
    body
}

/// A one-page PDF showing `image` at its pixel size (96 dpi). Transparent
/// pixels become white, as PDF images from JPEG data have no alpha.
pub fn from_image(image: &image::DynamicImage) -> Result<Vec<u8>, String> {
    let rgba = image.to_rgba8();
    let rgb = image::RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let over = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
        image::Rgb([over(r), over(g), over(b)])
    });
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 92).encode_image(&rgb).map_err(|e| e.to_string())?;
    // PDF pages are at most 200 inches wide.
    let scale = PX.min(14_400.0 / rgb.width().max(rgb.height()) as f32);
    let (w, h) = (rgb.width() as f32 * scale, rgb.height() as f32 * scale);
    let content = format!("q {w:.2} 0 0 {h:.2} 0 0 cm /Im0 Do Q");
    Ok(assemble(&[
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.2} {h:.2}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>").into_bytes(),
        stream(
            &format!("/Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", rgb.width(), rgb.height()),
            &jpeg,
        ),
        stream("", content.as_bytes()),
    ]))
}

/// Lines of `text` wrapped to `width` characters; tabs become four spaces.
fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for line in text.replace("\r\n", "\n").replace('\t', "    ").split('\n') {
        let chars: Vec<char> = line.chars().collect();
        if chars.is_empty() {
            lines.push(String::new());
        }
        let mut rest = &chars[..];
        while !rest.is_empty() {
            let mut cut = rest.len().min(width);
            if cut < rest.len() {
                // Break after the last space when there is one.
                if let Some(space) = rest[..cut].iter().rposition(|c| *c == ' ') {
                    if space > 0 {
                        cut = space + 1;
                    }
                }
            }
            lines.push(rest[..cut].iter().collect::<String>().trim_end().to_string());
            rest = &rest[cut..];
        }
    }
    lines
}

/// A PDF string in WinAnsi encoding: Latin-1 characters stay, others become "?".
fn pdf_string(line: &str) -> Vec<u8> {
    let mut out = vec![b'('];
    for c in line.chars() {
        let code = c as u32;
        match c {
            '(' | ')' | '\\' => out.extend_from_slice(&[b'\\', c as u8]),
            _ if (0x20..0x7F).contains(&code) || (0xA0..=0xFF).contains(&code) => out.push(code as u8),
            _ => out.push(b'?'),
        }
    }
    out.push(b')');
    out
}

/// Plain text on A4 pages in Courier, wrapped and paginated.
pub fn from_text(text: &str) -> Vec<u8> {
    let columns = ((A4.0 - 2.0 * MARGIN) / CHAR_WIDTH) as usize;
    let rows = ((A4.1 - 2.0 * MARGIN) / LINE_HEIGHT) as usize;
    let lines = wrap(text, columns);
    let pages: Vec<&[String]> = if lines.is_empty() { vec![&[][..]] } else { lines.chunks(rows).collect() };

    // 1 catalog, 2 pages, 3 font, then a page and its content per page.
    let kids: Vec<String> = (0..pages.len()).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
    let mut objects = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), pages.len()).into_bytes(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>".to_vec(),
    ];
    for (i, page) in pages.iter().enumerate() {
        let mut content = format!("BT /F1 {FONT_SIZE} Tf {LINE_HEIGHT} TL {MARGIN} {} Td\n", A4.1 - MARGIN - FONT_SIZE).into_bytes();
        for line in page.iter() {
            content.extend(pdf_string(line));
            content.extend_from_slice(b" Tj T*\n");
        }
        content.extend_from_slice(b"ET");
        objects.push(
            format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {} {}] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>", A4.0, A4.1, 5 + i * 2)
                .into_bytes(),
        );
        objects.push(stream("", &content));
    }
    assemble(&objects)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wraps_and_paginates_text() {
        assert_eq!(wrap("aaa bbb ccc", 8), ["aaa bbb", "ccc"]);
        assert_eq!(wrap("abcdefghij", 4), ["abcd", "efgh", "ij"]);
        assert_eq!(wrap("a\n\nb", 4), ["a", "", "b"]);
        let pdf = from_text(&"line\n".repeat(200));
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.contains("/Count 4"));
        assert!(text.trim_end().ends_with("%%EOF"));
    }

    #[test]
    fn escapes_pdf_strings() {
        assert_eq!(pdf_string("a(b)\\ é €"), b"(a\\(b\\)\\\\ \xE9 ?)".to_vec());
    }

    #[test]
    fn writes_an_image_page() {
        let image = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(40, 20, image::Rgba([255, 0, 0, 0])));
        let pdf = from_image(&image).unwrap();
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.contains("/MediaBox [0 0 30.00 15.00]"));
        assert!(text.contains("/DCTDecode"));
    }
}
