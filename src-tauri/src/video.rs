//! The video editor's FFmpeg side: reading a file's streams (`probe`) and
//! rendering a timeline to a file (`export`). The timeline arrives
//! flattened: every visible clip with its source range, place, speed and
//! volume. One filter graph does the work: video clips are trimmed, sped
//! up, fitted to the frame and overlaid on black in track order; audio
//! clips are trimmed, sped up (pitch kept), shaped by their volume points,
//! delayed to their start and mixed. Pictures with a geometry are cropped,
//! scaled, coloured, turned and faded as in the editor's preview, then
//! overlaid with their centre where the editor put it.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_video: bool,
    pub has_audio: bool,
}

/// Streams and length of a media file from `ffmpeg -i`'s report.
pub fn parse_probe(report: &str) -> MediaInfo {
    let mut info = MediaInfo::default();
    for line in report.lines().map(str::trim) {
        if let Some(rest) = line.strip_prefix("Duration: ") {
            let time = rest.split(',').next().unwrap_or("");
            let parts: Vec<f64> = time.split(':').filter_map(|p| p.trim().parse().ok()).collect();
            if parts.len() == 3 {
                info.duration = parts[0] * 3600.0 + parts[1] * 60.0 + parts[2];
            }
        } else if line.starts_with("Stream #") && line.contains("Video:") && !info.has_video {
            // Cover art in audio files is a still "video" stream.
            if line.contains("(attached pic)") {
                continue;
            }
            info.has_video = true;
            for part in line.split([',', ' ']) {
                if let Some((w, h)) = part.split_once('x') {
                    if let (Ok(w), Ok(h)) = (w.parse(), h.trim_end_matches(|c: char| !c.is_ascii_digit()).parse()) {
                        if info.width == 0 {
                            info.width = w;
                            info.height = h;
                        }
                    }
                }
            }
            let words: Vec<&str> = line.split_whitespace().collect();
            for pair in words.windows(2) {
                if pair[1].starts_with("fps") {
                    info.fps = pair[0].parse().unwrap_or(0.0);
                }
            }
        } else if line.starts_with("Stream #") && line.contains("Audio:") {
            info.has_audio = true;
        }
    }
    info
}

pub fn probe(ffmpeg: &Path, path: &Path) -> AppResult<MediaInfo> {
    let mut command = Command::new(ffmpeg);
    command.args(["-hide_banner", "-i"]).arg(path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    hide_window(&mut command);
    // ffmpeg exits with an error when no output is given; the report is all we need.
    let output = command.output()?;
    let info = parse_probe(&String::from_utf8_lossy(&output.stderr));
    if !info.has_video && !info.has_audio {
        return Err(AppError::Command(format!("{} has no audio or video ffmpeg can read", path.display())));
    }
    Ok(info)
}

pub(crate) fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let _ = command;
}

#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Point {
    pub t: f64,
    pub gain: f64,
}

fn one() -> f64 {
    1.0
}

/// Where and how a picture is drawn (see `layout.ts`); sizes in frame pixels.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Geometry {
    #[serde(default)]
    pub crop_x: f64,
    #[serde(default)]
    pub crop_y: f64,
    #[serde(default = "one")]
    pub crop_w: f64,
    #[serde(default = "one")]
    pub crop_h: f64,
    pub width: u32,
    pub height: u32,
    pub cx: f64,
    pub cy: f64,
    #[serde(default)]
    pub rotation: f64,
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default)]
    pub flip_h: bool,
    #[serde(default)]
    pub flip_v: bool,
    #[serde(default = "one")]
    pub brightness: f64,
    #[serde(default = "one")]
    pub contrast: f64,
    #[serde(default = "one")]
    pub saturation: f64,
    #[serde(default)]
    pub blur: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
}

impl Geometry {
    /// Filters from the cropped, scaled picture to its finished look (RGBA, transparent where turned).
    fn filters(&self, start: f64, duration: f64) -> Vec<String> {
        let mut f = Vec::new();
        let full = self.crop_x <= 0.0 && self.crop_y <= 0.0 && self.crop_w >= 1.0 && self.crop_h >= 1.0;
        if !full {
            f.push(format!(
                "crop=w=iw*{}:h=ih*{}:x=iw*{}:y=ih*{}",
                num(self.crop_w),
                num(self.crop_h),
                num(self.crop_x),
                num(self.crop_y)
            ));
        }
        f.push(format!("scale={}:{}", self.width.max(2), self.height.max(2)));
        f.push("setsar=1".into());
        f.push("format=rgba".into());
        // As CSS filters: brightness multiplies, contrast pulls away from grey, saturation mixes with luma.
        if (self.brightness - 1.0).abs() > 1e-6 {
            let b = num(self.brightness.max(0.0));
            f.push(format!("colorchannelmixer=rr={b}:gg={b}:bb={b}"));
        }
        if (self.contrast - 1.0).abs() > 1e-6 {
            let c = num(self.contrast.max(0.0));
            let e = format!("clip((val-127.5)*{c}+127.5,0,255)");
            f.push(format!("lutrgb=r='{e}':g='{e}':b='{e}'"));
        }
        if (self.saturation - 1.0).abs() > 1e-6 {
            let s = self.saturation.max(0.0);
            let (r, g, b) = (0.213, 0.715, 0.072);
            f.push(format!(
                "colorchannelmixer=rr={}:rg={}:rb={}:gr={}:gg={}:gb={}:br={}:bg={}:bb={}",
                num(r + (1.0 - r) * s),
                num(g - g * s),
                num(b - b * s),
                num(r - r * s),
                num(g + (1.0 - g) * s),
                num(b - b * s),
                num(r - r * s),
                num(g - g * s),
                num(b + (1.0 - b) * s)
            ));
        }
        if self.blur > 0.0 {
            f.push(format!("gblur=sigma={}", num(self.blur)));
        }
        if self.opacity < 1.0 {
            f.push(format!("colorchannelmixer=aa={}", num(self.opacity.clamp(0.0, 1.0))));
        }
        if self.flip_h {
            f.push("hflip".into());
        }
        if self.flip_v {
            f.push("vflip".into());
        }
        let turn = self.rotation.rem_euclid(360.0);
        if turn > 1e-6 && (360.0 - turn) > 1e-6 {
            let a = num(self.rotation.to_radians());
            f.push(format!("rotate={a}:ow=rotw({a}):oh=roth({a}):c=none"));
        }
        if self.fade_in > 0.0 {
            f.push(format!("fade=t=in:st={}:d={}:alpha=1", num(start), num(self.fade_in.min(duration))));
        }
        if self.fade_out > 0.0 {
            let d = self.fade_out.min(duration);
            f.push(format!("fade=t=out:st={}:d={}:alpha=1", num(start + duration - d), num(d)));
        }
        f
    }
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportClip {
    pub source: String,
    /// "video", "image" or "audio": what is taken from the source.
    pub kind: String,
    /// Higher tracks are drawn over lower ones.
    pub layer: u32,
    pub start: f64,
    #[serde(rename = "in")]
    pub in_point: f64,
    pub out: f64,
    pub speed: f64,
    pub volume: f64,
    /// Volume points in seconds from the clip's start on the timeline.
    #[serde(default)]
    pub envelope: Vec<Point>,
    /// Place and look of a picture; without it the picture is fitted into the frame.
    #[serde(default)]
    pub geometry: Option<Geometry>,
    /// Sound: bass, mids and treble in decibels.
    #[serde(default)]
    pub eq: Option<Equalizer>,
}

/// Three bands with the editor's crossovers (`crate::video_analysis`): a low
/// shelf, a bell in the middle and a high shelf, matching the preview's
/// Web Audio filters.
#[derive(Deserialize, Debug, Clone, Copy, Default)]
pub struct Equalizer {
    #[serde(default)]
    pub low: f64,
    #[serde(default)]
    pub mid: f64,
    #[serde(default)]
    pub high: f64,
}

impl Equalizer {
    pub fn filters(&self) -> Vec<String> {
        let mut out = Vec::new();
        if self.low.abs() > 0.05 {
            out.push(format!("bass=g={}:f={}:t=s:w=1", num(self.low), crate::video_analysis::LOW));
        }
        if self.mid.abs() > 0.05 {
            out.push(format!("equalizer=f=1000:t=o:w=2:g={}", num(self.mid)));
        }
        if self.high.abs() > 0.05 {
            out.push(format!("treble=g={}:f={}:t=s:w=1", num(self.high), crate::video_analysis::HIGH));
        }
        out
    }
}

impl ExportClip {
    fn duration(&self) -> f64 {
        (self.out - self.in_point) / self.speed.max(0.01)
    }
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportProject {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    pub clips: Vec<ExportClip>,
}

fn num(v: f64) -> String {
    let s = format!("{v:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-" { "0".into() } else { s.to_string() }
}

/// `atempo` takes 0.5 to 2 per filter; other speeds chain several.
fn atempo(speed: f64) -> Vec<String> {
    let mut s = speed;
    let mut out = Vec::new();
    while s > 2.0 {
        out.push("atempo=2".into());
        s /= 2.0;
    }
    while s < 0.5 {
        out.push("atempo=0.5".into());
        s /= 0.5;
    }
    if (s - 1.0).abs() > 1e-6 {
        out.push(format!("atempo={}", num(s)));
    }
    out
}

/// A piecewise linear volume over `t` (seconds), flat before the first and after the last point.
pub fn envelope_expr(points: &[Point]) -> Option<String> {
    let mut points: Vec<Point> = points.to_vec();
    points.sort_by(|a, b| a.t.total_cmp(&b.t));
    let last = points.last()?;
    let mut expr = num(last.gain);
    for pair in points.windows(2).rev() {
        let (a, b) = (pair[0], pair[1]);
        let span = (b.t - a.t).max(1e-6);
        let segment = format!("{}+({})*(t-{})/{}", num(a.gain), num(b.gain - a.gain), num(a.t), num(span));
        expr = format!("if(lt(t,{}),{},{})", num(b.t), segment, expr);
    }
    let first = points[0];
    Some(format!("if(lt(t,{}),{},{})", num(first.t), num(first.gain), expr))
}

const AUDIO_ONLY: &[&str] = &["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"];

/// The ffmpeg arguments that render `project` into `output` (its extension picks the format).
pub fn build_args(project: &ExportProject, output: &Path) -> AppResult<Vec<String>> {
    let ext = output.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_ascii_lowercase();
    let audio_only = AUDIO_ONLY.contains(&ext.as_str());
    let gif = ext == "gif";
    let (w, h, fps) = (project.width.max(2) / 2 * 2, project.height.max(2) / 2 * 2, if project.fps > 0.0 { project.fps } else { 30.0 });
    let total = project.duration.max(0.04);
    let mut args: Vec<String> = ["-hide_banner", "-y", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
    let mut graph: Vec<String> = Vec::new();

    for clip in &project.clips {
        if clip.kind == "image" {
            args.extend(["-loop".into(), "1".into(), "-framerate".into(), num(fps), "-t".into(), num(clip.duration() + 0.1)]);
        }
        args.extend(["-i".into(), clip.source.clone()]);
    }

    let mut video: Vec<(usize, &ExportClip)> = project.clips.iter().enumerate().filter(|(_, c)| c.kind != "audio").collect();
    video.sort_by(|a, b| a.1.layer.cmp(&b.1.layer).then(a.1.start.total_cmp(&b.1.start)));
    let audio: Vec<(usize, &ExportClip)> = project.clips.iter().enumerate().filter(|(_, c)| c.kind == "audio").collect();

    if !audio_only {
        graph.push(format!("color=c=black:s={w}x{h}:r={}:d={}[base0]", num(fps), num(total)));
        for (k, (i, clip)) in video.iter().enumerate() {
            // Transparent bars, so lower tracks show around a smaller picture (as in the preview).
            let fit = format!("scale={w}:{h}:force_original_aspect_ratio=decrease,format=yuva420p,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1");
            let timing = if clip.kind == "image" {
                format!("trim=duration={},setpts=PTS-STARTPTS+{}/TB", num(clip.duration()), num(clip.start))
            } else {
                format!(
                    "trim=start={}:end={},setpts=(PTS-STARTPTS)/{}+{}/TB",
                    num(clip.in_point),
                    num(clip.out),
                    num(clip.speed.max(0.01)),
                    num(clip.start)
                )
            };
            let enable = format!("enable='between(t,{},{})'", num(clip.start), num(clip.start + clip.duration()));
            if let Some(g) = &clip.geometry {
                let look = g.filters(clip.start, clip.duration()).join(",");
                graph.push(format!("[{i}:v]{timing},fps={},{look}[v{k}]", num(fps)));
                graph.push(format!(
                    "[base{k}][v{k}]overlay=x={}-w/2:y={}-h/2:eof_action=pass:{enable}[base{}]",
                    num(g.cx),
                    num(g.cy),
                    k + 1
                ));
            } else {
                graph.push(format!("[{i}:v]{timing},fps={},{fit}[v{k}]", num(fps)));
                graph.push(format!("[base{k}][v{k}]overlay=eof_action=pass:{enable}[base{}]", k + 1));
            }
        }
        let last = video.len();
        if gif {
            graph.push(format!("[base{last}]fps={},split[g0][g1];[g0]palettegen[p];[g1][p]paletteuse[vout]", num(fps.min(15.0))));
        } else {
            graph.push(format!("[base{last}]format=yuv420p[vout]"));
        }
    }

    if !gif {
        if audio.is_empty() {
            graph.push(format!("anullsrc=r=48000:cl=stereo,atrim=0:{}[aout]", num(total)));
        } else {
            for (k, (i, clip)) in audio.iter().enumerate() {
                let mut chain = vec![
                    format!("atrim=start={}:end={}", num(clip.in_point), num(clip.out)),
                    "asetpts=PTS-STARTPTS".into(),
                ];
                chain.extend(atempo(clip.speed));
                chain.push("aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo".into());
                if let Some(eq) = clip.eq {
                    chain.extend(eq.filters());
                }
                if (clip.volume - 1.0).abs() > 1e-6 {
                    chain.push(format!("volume={}", num(clip.volume)));
                }
                if let Some(expr) = envelope_expr(&clip.envelope) {
                    chain.push(format!("volume=eval=frame:volume='{expr}'"));
                }
                chain.push(format!("adelay={}:all=1", (clip.start * 1000.0).round() as i64));
                graph.push(format!("[{i}:a]{}[a{k}]", chain.join(",")));
            }
            let inputs: String = (0..audio.len()).map(|k| format!("[a{k}]")).collect();
            graph.push(format!(
                "{inputs}amix=inputs={}:normalize=0:dropout_transition=0,apad,atrim=0:{}[aout]",
                audio.len(),
                num(total)
            ));
        }
    }

    args.extend(["-filter_complex".into(), graph.join(";")]);
    if !audio_only {
        args.extend(["-map".into(), "[vout]".into()]);
    }
    if !gif {
        args.extend(["-map".into(), "[aout]".into()]);
    }
    match ext.as_str() {
        "webm" => args.extend(["-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-row-mt", "1", "-c:a", "libopus", "-b:a", "160k"].map(String::from)),
        "gif" => args.extend(["-loop", "0"].map(String::from)),
        "mp4" | "m4v" | "mov" | "mkv" => {
            args.extend(["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k"].map(String::from));
            if ext != "mkv" {
                args.extend(["-movflags".into(), "+faststart".into()]);
            }
        }
        "mp3" => args.extend(["-c:a", "libmp3lame", "-q:a", "2"].map(String::from)),
        e if AUDIO_ONLY.contains(&e) => {}
        other => return Err(AppError::InvalidArgument(format!("cannot export video as .{other}"))),
    }
    args.extend(["-t".into(), num(total)]);
    args.push(output.display().to_string());
    Ok(args)
}

/// Running exports by id, so they can be cancelled.
#[derive(Default, Clone)]
pub struct Exports {
    running: Arc<Mutex<HashMap<String, Child>>>,
}

impl Exports {
    pub fn cancel(&self, id: &str) {
        if let Some(child) = self.running.lock().unwrap_or_else(|e| e.into_inner()).get_mut(id) {
            let _ = child.kill();
        }
    }

    /// Renders into a temporary file next to `output`, then moves it into
    /// place, so exporting over a source of the edit works and a failed
    /// export leaves nothing behind. `progress` gets 0 to 1.
    pub fn run(&self, ffmpeg: &Path, project: &ExportProject, output: &Path, id: &str, progress: impl Fn(f64) + Send + 'static) -> AppResult<()> {
        if project.clips.is_empty() {
            return Err(AppError::InvalidArgument("the timeline is empty".into()));
        }
        let ext = output.extension().and_then(|e| e.to_str()).unwrap_or("mp4");
        let stem = output.file_stem().and_then(|s| s.to_str()).unwrap_or("export");
        let temp: PathBuf = output.with_file_name(format!("{stem}.creacore-export.{ext}"));
        // Drawn text arrives as PNG data URLs; FFmpeg reads them from temporary files.
        let mut project = project.clone();
        let mut written: Vec<PathBuf> = Vec::new();
        let cleanup = |files: &[PathBuf]| {
            for file in files {
                let _ = std::fs::remove_file(file);
            }
        };
        for (n, clip) in project.clips.iter_mut().enumerate() {
            if let Some(data) = clip.source.strip_prefix("data:image/png;base64,") {
                use base64::Engine;
                let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| AppError::InvalidArgument(format!("text picture: {e}")))?;
                let file = std::env::temp_dir().join(format!("creacore-{id}-{n}.png"));
                if let Err(error) = std::fs::write(&file, bytes) {
                    cleanup(&written);
                    return Err(error.into());
                }
                clip.source = file.display().to_string();
                written.push(file);
            }
        }
        let result = self.render(ffmpeg, &project, output, &temp, id, progress);
        cleanup(&written);
        result
    }

    fn render(&self, ffmpeg: &Path, project: &ExportProject, output: &Path, temp: &Path, id: &str, progress: impl Fn(f64) + Send + 'static) -> AppResult<()> {
        let args = build_args(project, temp)?;
        let mut command = Command::new(ffmpeg);
        command.args(&args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        hide_window(&mut command);
        let mut child = command.spawn()?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let total = project.duration.max(0.04);
        let reader = std::thread::spawn(move || {
            let Some(stdout) = stdout else { return };
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
                    progress((us / 1e6 / total).clamp(0.0, 1.0));
                }
            }
        });
        let errors = std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut stderr) = stderr {
                let _ = std::io::Read::read_to_string(&mut stderr, &mut text);
            }
            text
        });
        self.running.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), child);
        let status = loop {
            let done = {
                let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
                let child = running.get_mut(id).expect("export is registered");
                child.try_wait()?
            };
            if let Some(status) = done {
                break status;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        };
        self.running.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        let _ = reader.join();
        let stderr = errors.join().unwrap_or_default();
        if !status.success() {
            let _ = std::fs::remove_file(temp);
            let line = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("ffmpeg failed");
            return Err(AppError::Command(if status.code().is_none() || line.contains("Exiting normally") { "export cancelled".into() } else { line.to_string() }));
        }
        if output.exists() {
            std::fs::remove_file(output)?;
        }
        std::fs::rename(temp, output)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ffmpeg_reports() {
        let report = "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':\n  Duration: 00:01:02.50, start: 0.000000, bitrate: 1205 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 1100 kb/s, 29.97 fps, 29.97 tbr, 30k tbn (default)\n  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 96 kb/s (default)\n";
        assert_eq!(parse_probe(report), MediaInfo { duration: 62.5, width: 1920, height: 1080, fps: 29.97, has_video: true, has_audio: true });
        let mp3 = "  Duration: 00:00:03.00, start: 0.025057, bitrate: 128 kb/s\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s\n  Stream #0:1: Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 300x300, 90k tbr, 90k tbn (attached pic)\n";
        let info = parse_probe(mp3);
        assert!(info.has_audio && !info.has_video);
    }

    #[test]
    fn builds_volume_curves() {
        assert_eq!(envelope_expr(&[]), None);
        assert_eq!(envelope_expr(&[Point { t: 1.0, gain: 0.5 }]).unwrap(), "if(lt(t,1),0.5,0.5)");
        let e = envelope_expr(&[Point { t: 2.0, gain: 0.0 }, Point { t: 0.0, gain: 1.0 }]).unwrap();
        assert_eq!(e, "if(lt(t,0),1,if(lt(t,2),1+(-1)*(t-0)/2,0))");
        assert_eq!(atempo(4.0), ["atempo=2", "atempo=2"]);
        assert_eq!(atempo(0.25), ["atempo=0.5", "atempo=0.5"]);
        assert!(atempo(1.0).is_empty());
    }

    #[test]
    fn builds_a_filter_graph() {
        let clip = |kind: &str, layer, start, speed| ExportClip {
            source: format!("{kind}.src"),
            kind: kind.into(),
            layer,
            start,
            in_point: 1.0,
            out: 5.0,
            speed,
            volume: 1.0,
            envelope: vec![],
            geometry: None,
            eq: None,
        };
        let mut sound = clip("audio", 0, 0.0, 2.0);
        sound.eq = Some(Equalizer { low: 6.0, mid: 0.0, high: -3.0 });
        let project = ExportProject { width: 1280, height: 720, fps: 30.0, duration: 8.0, clips: vec![clip("video", 0, 0.0, 2.0), sound, clip("image", 1, 2.0, 1.0)] };
        let args = build_args(&project, Path::new("out.mp4")).unwrap();
        let graph = &args[args.iter().position(|a| a == "-filter_complex").unwrap() + 1];
        assert!(graph.contains("[0:v]trim=start=1:end=5,setpts=(PTS-STARTPTS)/2+0/TB"));
        assert!(graph.contains("[1:a]atrim=start=1:end=5,asetpts=PTS-STARTPTS,atempo=2"));
        assert!(graph.contains("bass=g=6:f=250:t=s:w=1,treble=g=-3:f=4000:t=s:w=1"), "{graph}");
        assert!(graph.contains("[2:v]trim=duration=4,setpts=PTS-STARTPTS+2/TB"));
        assert!(graph.contains("overlay=eof_action=pass:enable='between(t,2,6)'"));
        assert!(args.contains(&"-loop".to_string()));
        assert!(args.contains(&"libx264".to_string()));

        let mut placed = clip("image", 1, 2.0, 1.0);
        placed.geometry = Some(Geometry {
            crop_x: 0.1,
            crop_y: 0.0,
            crop_w: 0.8,
            crop_h: 1.0,
            width: 640,
            height: 360,
            cx: 900.0,
            cy: 200.0,
            rotation: 90.0,
            opacity: 0.5,
            flip_h: true,
            flip_v: false,
            brightness: 1.0,
            contrast: 1.5,
            saturation: 0.0,
            blur: 3.0,
            fade_in: 1.0,
            fade_out: 0.5,
        });
        let project = ExportProject { width: 1280, height: 720, fps: 30.0, duration: 8.0, clips: vec![placed] };
        let args = build_args(&project, Path::new("out.mp4")).unwrap();
        let graph = &args[args.iter().position(|a| a == "-filter_complex").unwrap() + 1];
        assert!(graph.contains("crop=w=iw*0.8:h=ih*1:x=iw*0.1:y=ih*0,scale=640:360,setsar=1,format=rgba"), "{graph}");
        assert!(graph.contains("lutrgb=r='clip((val-127.5)*1.5+127.5,0,255)'"), "{graph}");
        assert!(graph.contains("gblur=sigma=3,colorchannelmixer=aa=0.5,hflip,rotate=1.5708:ow=rotw(1.5708):oh=roth(1.5708):c=none"), "{graph}");
        assert!(graph.contains("fade=t=in:st=2:d=1:alpha=1,fade=t=out:st=5.5:d=0.5:alpha=1"), "{graph}");
        assert!(graph.contains("overlay=x=900-w/2:y=200-h/2:eof_action=pass"), "{graph}");
        let audio = build_args(&project, Path::new("out.mp3")).unwrap();
        assert!(!audio.contains(&"[vout]".to_string()));
        assert!(build_args(&project, Path::new("out.xyz")).is_err());
    }
}
