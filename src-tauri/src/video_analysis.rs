//! What the video editor's timeline draws inside clips, read once per file
//! through FFmpeg and cached on disk by path, size and change time:
//!
//! - `sound_bands`: the loudness of bass, mids and treble, `BINS_PER_SECOND`
//!   times a second, three bytes each (peak of the band, 0 to 255). The
//!   sound is read as 16 kHz mono and split with the same crossovers the
//!   editor's equalizer uses (250 Hz and 4 kHz).
//! - `frame_colors`: the most prominent colour of the picture once a
//!   second, three bytes (RGB) each. Only key frames are decoded, so a long
//!   video takes seconds, not minutes.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::error::{AppError, AppResult};
use crate::util::hide_window;

pub const BINS_PER_SECOND: u32 = 50;
const RATE: f64 = 16_000.0;
pub const LOW: f64 = 250.0;
pub const HIGH: f64 = 4_000.0;
/// Bumped when the cached data changes meaning.
const VERSION: u32 = 1;

/// A file name for something made from `path`, new when that file changes.
pub fn cache_name(path: &Path, kind: &str) -> AppResult<String> {
    let meta = std::fs::metadata(path)?;
    let mut hasher = DefaultHasher::new();
    (path, meta.len(), meta.modified().ok(), VERSION, kind).hash(&mut hasher);
    Ok(format!("{:016x}.{kind}", hasher.finish()))
}

fn cached(cache: &Path, path: &Path, kind: &str, make: impl FnOnce() -> AppResult<Vec<u8>>) -> AppResult<Vec<u8>> {
    let file = cache.join(cache_name(path, kind)?);
    if let Ok(bytes) = std::fs::read(&file) {
        return Ok(bytes);
    }
    let bytes = make()?;
    let _ = std::fs::create_dir_all(cache);
    // In one step: half a file would be used from then on.
    let _ = crate::storage::write_atomic(&file, &bytes);
    Ok(bytes)
}

/// Folder of cached analyses.
pub fn cache_dir(base: PathBuf) -> PathBuf {
    base.join("video-analysis")
}

fn ffmpeg_output(ffmpeg: &Path, args: &[&str], path: &Path, tail: &[&str]) -> AppResult<std::process::Child> {
    crate::video::refuse_playlist(path)?;
    let mut command = Command::new(ffmpeg);
    command
        .args(["-hide_banner", "-loglevel", "error"])
        .args(args)
        .args(crate::video::LOCAL_ONLY)
        .arg("-i")
        .arg(path)
        .args(tail)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_window(&mut command);
    Ok(command.spawn()?)
}

/// What FFmpeg gave before it failed is not all of it, and must not be kept.
fn finished(child: &mut std::process::Child) -> AppResult<()> {
    if child.wait()?.success() { Ok(()) } else { Err(AppError::Command("FFmpeg could not read all of this file".into())) }
}

/// A second-order filter (RBJ cookbook), run sample by sample.
#[derive(Clone, Copy)]
pub struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl Biquad {
    fn new(b: [f64; 3], a: [f64; 3]) -> Self {
        Self { b0: b[0] / a[0], b1: b[1] / a[0], b2: b[2] / a[0], a1: a[1] / a[0], a2: a[2] / a[0], x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    pub fn lowpass(freq: f64, rate: f64) -> Self {
        let w = 2.0 * std::f64::consts::PI * freq / rate;
        let alpha = w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let c = w.cos();
        Self::new([(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha])
    }

    pub fn highpass(freq: f64, rate: f64) -> Self {
        let w = 2.0 * std::f64::consts::PI * freq / rate;
        let alpha = w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let c = w.cos();
        Self::new([(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha])
    }

    pub fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// Splits samples into bass, mids and treble and keeps each band's peak per bin.
pub struct BandSplitter {
    low: Biquad,
    mid_high: Biquad,
    mid_low: Biquad,
    high: Biquad,
    per_bin: usize,
    count: usize,
    peaks: [f64; 3],
    pub out: Vec<u8>,
}

impl BandSplitter {
    pub fn new(rate: f64) -> Self {
        Self {
            low: Biquad::lowpass(LOW, rate),
            mid_high: Biquad::highpass(LOW, rate),
            mid_low: Biquad::lowpass(HIGH, rate),
            high: Biquad::highpass(HIGH, rate),
            per_bin: (rate / BINS_PER_SECOND as f64).round() as usize,
            count: 0,
            peaks: [0.0; 3],
            out: Vec::new(),
        }
    }

    pub fn push(&mut self, sample: f64) {
        let bands = [self.low.run(sample), self.mid_low.run(self.mid_high.run(sample)), self.high.run(sample)];
        for (peak, value) in self.peaks.iter_mut().zip(bands) {
            *peak = peak.max(value.abs());
        }
        self.count += 1;
        if self.count == self.per_bin {
            self.flush();
        }
    }

    pub fn flush(&mut self) {
        if self.count == 0 {
            return;
        }
        for peak in self.peaks {
            self.out.push((peak.min(1.0) * 255.0).round() as u8);
        }
        self.count = 0;
        self.peaks = [0.0; 3];
    }
}

pub fn sound_bands(ffmpeg: &Path, path: &Path, cache: &Path) -> AppResult<Vec<u8>> {
    cached(cache, path, "bands", || {
        let rate = (RATE as u32).to_string();
        let mut child = ffmpeg_output(ffmpeg, &[], path, &["-vn", "-ac", "1", "-ar", &rate, "-f", "f32le", "-"])?;
        let mut stdout = child.stdout.take().ok_or_else(|| AppError::Internal("no FFmpeg output".into()))?;
        let mut splitter = BandSplitter::new(RATE);
        let mut buffer = vec![0u8; 64 * 1024];
        let mut rest: Vec<u8> = Vec::new();
        loop {
            let n = stdout.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            rest.extend_from_slice(&buffer[..n]);
            let whole = rest.len() / 4 * 4;
            for chunk in rest[..whole].chunks_exact(4) {
                splitter.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]) as f64);
            }
            rest.drain(..whole);
        }
        finished(&mut child)?;
        splitter.flush();
        if splitter.out.is_empty() {
            return Err(AppError::Command("FFmpeg found no sound".into()));
        }
        Ok(splitter.out)
    })
}

const FRAME_W: usize = 16;
const FRAME_H: usize = 9;

/// The colour that stands out in a small frame: pixels are grouped into
/// coarse colour boxes, weighted towards saturated ones, and the heaviest
/// box's average wins.
pub fn dominant(pixels: &[u8]) -> [u8; 3] {
    let mut weight = vec![0.0f64; 512];
    let mut sum = vec![[0.0f64; 3]; 512];
    for p in pixels.chunks_exact(3) {
        let (r, g, b) = (p[0] as f64, p[1] as f64, p[2] as f64);
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let saturation = if max > 0.0 { (max - min) / max } else { 0.0 };
        let w = 1.0 + 3.0 * saturation;
        let i = ((p[0] as usize >> 5) << 6) | ((p[1] as usize >> 5) << 3) | (p[2] as usize >> 5);
        weight[i] += w;
        for c in 0..3 {
            sum[i][c] += p[c] as f64 * w;
        }
    }
    let best = (0..512).max_by(|&a, &b| weight[a].total_cmp(&weight[b])).unwrap_or(0);
    if weight[best] == 0.0 {
        return [0, 0, 0];
    }
    [0, 1, 2].map(|c| (sum[best][c] / weight[best]).round() as u8)
}

pub fn frame_colors(ffmpeg: &Path, path: &Path, cache: &Path) -> AppResult<Vec<u8>> {
    cached(cache, path, "colors", || {
        let filter = format!("fps=1,scale={FRAME_W}:{FRAME_H}:flags=area");
        let mut child = ffmpeg_output(ffmpeg, &["-skip_frame", "nokey"], path, &["-an", "-vf", &filter, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])?;
        let mut stdout = child.stdout.take().ok_or_else(|| AppError::Internal("no FFmpeg output".into()))?;
        let mut raw = Vec::new();
        stdout.read_to_end(&mut raw)?;
        finished(&mut child)?;
        let size = FRAME_W * FRAME_H * 3;
        let out: Vec<u8> = raw.chunks_exact(size).flat_map(dominant).collect();
        if out.is_empty() {
            return Err(AppError::Command("FFmpeg found no picture".into()));
        }
        Ok(out)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freq: f64, seconds: f64) -> Vec<u8> {
        let mut s = BandSplitter::new(RATE);
        for i in 0..(RATE * seconds) as usize {
            s.push(0.8 * (2.0 * std::f64::consts::PI * freq * i as f64 / RATE).sin());
        }
        s.flush();
        s.out
    }

    #[test]
    fn splits_bass_mids_and_treble() {
        let at = |out: &[u8], band: usize| out[out.len() - 3 + band];
        let bass = tone(60.0, 0.5);
        assert!(at(&bass, 0) > 150 && at(&bass, 1) < 60 && at(&bass, 2) < 5, "{:?}", &bass[bass.len() - 3..]);
        let mid = tone(1000.0, 0.5);
        assert!(at(&mid, 1) > 150 && at(&mid, 0) < 30 && at(&mid, 2) < 60, "{:?}", &mid[mid.len() - 3..]);
        let treble = tone(6000.0, 0.5);
        assert!(at(&treble, 2) > 150 && at(&treble, 0) < 5, "{:?}", &treble[treble.len() - 3..]);
        assert_eq!(bass.len(), 3 * (BINS_PER_SECOND as usize / 2));
    }

    #[test]
    fn finds_the_colour_that_stands_out() {
        // Mostly grey with a third of strong red: red wins.
        let mut pixels = Vec::new();
        for i in 0..144 {
            pixels.extend_from_slice(if i % 3 == 0 { &[220, 20, 30] } else { &[120, 120, 120] });
        }
        let [r, g, b] = dominant(&pixels);
        assert!(r > 200 && g < 40 && b < 40, "{r} {g} {b}");
    }
}
