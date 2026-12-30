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
use crate::util::{hide_window, Locked};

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

/// Before every input: a "video" can be a playlist that names addresses on the internet.
pub(crate) const LOCAL_ONLY: [&str; 2] = ["-protocol_whitelist", "file,pipe,data,crypto"];

/// FFmpeg looks at what a file holds, not at its name. A "video" that is a
/// list of other files could make it read any of them, also on another
/// computer, where Windows signs in by itself.
pub(crate) fn refuse_playlist(path: &Path) -> AppResult<()> {
    use std::io::Read;
    let mut head = Vec::new();
    std::fs::File::open(path)?.take(256 * 1024).read_to_end(&mut head)?;
    let head = String::from_utf8_lossy(&head);
    let start = head.trim_start_matches(|c: char| c == '\u{feff}' || c.is_whitespace());
    let list = ["#EXTM3U", "ffconcat", "v=0"].iter().any(|s| start.starts_with(s))
        || (start.starts_with('<') && ["<MPD", "<SmoothStreamingMedia", "CompositionPlaylist", "AssetMap", "<smil"].iter().any(|s| start.contains(s)));
    if list {
        return Err(AppError::Command("This is a list of other files, not a video or sound".into()));
    }
    Ok(())
}

pub fn probe(ffmpeg: &Path, path: &Path) -> AppResult<MediaInfo> {
    refuse_playlist(path)?;
    let mut command = Command::new(ffmpeg);
    command.arg("-hide_banner").args(LOCAL_ONLY).arg("-i").arg(path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    hide_window(&mut command);
    // ffmpeg exits with an error when no output is given; the report is all we need.
    let output = command.output()?;
    let info = parse_probe(&String::from_utf8_lossy(&output.stderr));
    if !info.has_video && !info.has_audio {
        return Err(AppError::Command(format!("{} has no audio or video ffmpeg can read", path.display())));
    }
    Ok(info)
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
    /// Red, green, blue and offset giving the opacity when a colour is made transparent (`tone.ts`).
    #[serde(default)]
    pub key: Option<[f64; 4]>,
    /// Three rows of red, green, blue and offset (`tone.ts`).
    #[serde(default)]
    pub tone: Option<[f64; 12]>,
    #[serde(default)]
    pub sharpen: f64,
    #[serde(default)]
    pub vignette: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
    /// Movement in the clip's own time (`motion.ts`); the size above is then the largest one.
    #[serde(default)]
    pub motion: Vec<Motion>,
}

/// A moment of a movement; between two of them everything goes in straight lines.
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Motion {
    pub t: f64,
    pub cx: f64,
    pub cy: f64,
    pub scale: f64,
    pub rotation: f64,
    pub opacity: f64,
}

/// `value` of the points as an FFmpeg expression over `t`, which is timeline
/// time; nothing when it never changes. Halving keeps the nesting shallow.
fn motion_expr(points: &[Motion], start: f64, value: impl Fn(&Motion) -> f64 + Copy) -> Option<String> {
    let first = value(points.first()?);
    if points.iter().all(|p| (value(p) - first).abs() < 1e-6) {
        return None;
    }
    fn part(points: &[Motion], start: f64, value: impl Fn(&Motion) -> f64 + Copy) -> String {
        if points.len() == 2 {
            let (a, b) = (value(&points[0]), value(&points[1]));
            if (a - b).abs() < 1e-6 {
                return num(a);
            }
            return format!("{}+({})*(t-{})", num(a), precise((b - a) / (points[1].t - points[0].t).max(1e-6)), num(start + points[0].t));
        }
        let middle = points.len() / 2;
        format!("if(lt(t,{}),{},{})", num(start + points[middle].t), part(&points[..=middle], start, value), part(&points[middle..], start, value))
    }
    let last = points.last()?;
    Some(format!(
        "if(lt(t,{}),{},if(gte(t,{}),{},{}))",
        num(start + points[0].t),
        num(first),
        num(start + last.t),
        num(value(last)),
        part(points, start, value)
    ))
}

impl Geometry {
    /// Where the middle of the picture is, as FFmpeg expressions.
    fn center(&self, start: f64) -> (String, String) {
        let at = |fixed: f64, value: fn(&Motion) -> f64| motion_expr(&self.motion, start, value).unwrap_or_else(|| num(self.motion.first().map_or(fixed, value)));
        (at(self.cx, |m| m.cx), at(self.cy, |m| m.cy))
    }

    /// Filters from the cropped, scaled picture to its finished look (RGBA, transparent where turned).
    /// `name` tells this clip's filters apart in the graph.
    fn filters(&self, start: f64, duration: f64, name: usize) -> Vec<String> {
        let still = self.motion.first().copied().unwrap_or(Motion { t: 0.0, cx: self.cx, cy: self.cy, scale: 1.0, rotation: self.rotation, opacity: self.opacity });
        let turning = motion_expr(&self.motion, start, |m| m.rotation.to_radians());
        let fading = motion_expr(&self.motion, start, |m| m.opacity.clamp(0.0, 1.0)).is_some();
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
        if let Some(k) = self.key {
            // The mixer takes at most 2, so it makes a flatter edge that the table steepens; 16 bits keep that smooth.
            let steep = k.iter().fold(1.0f64, |m, v| m.max(v.abs() / 2.0)).min(1000.0);
            let [r, g, b, a] = k.map(|v| precise((v / steep).clamp(-2.0, 2.0)));
            f.push(format!("format=gbrap16le,colorchannelmixer=ar={r}:ag={g}:ab={b}:aa={a},lutrgb=a='clip(val*{},0,maxval)',format=rgba", num(steep)));
        }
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
        if let Some(m) = self.tone {
            let m = m.map(|v| precise(v.clamp(-2.0, 2.0)));
            f.push(format!(
                "colorchannelmixer=rr={}:rg={}:rb={}:ra={}:gr={}:gg={}:gb={}:ga={}:br={}:bg={}:bb={}:ba={}",
                m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]
            ));
        }
        if self.sharpen > 0.0 {
            let s = self.sharpen.min(4.0);
            let kernel = format!("0 -{s} 0 -{s} {} -{s} 0 -{s} 0", num(1.0 + 4.0 * s), s = num(s));
            f.push(format!("format=gbrap,convolution=0m='{kernel}':1m='{kernel}':2m='{kernel}',format=rgba"));
        }
        if self.vignette > 0.0 {
            // The filter knows no transparency, so that goes around it.
            let angle = num(self.vignette.min(1.0) * std::f64::consts::FRAC_PI_3);
            f.push(format!(
                "split[va{name}][vb{name}];[va{name}]alphaextract[vm{name}];[vb{name}]format=rgb24,vignette=a={angle}:dither=0[vv{name}];[vv{name}][vm{name}]alphamerge,format=rgba"
            ));
        }
        if self.blur > 0.0 {
            f.push(format!("gblur=sigma={}", num(self.blur)));
        }
        if fading {
            // One command per stretch, worked out again for every frame in it.
            let mut commands: Vec<String> = self
                .motion
                .windows(2)
                .map(|pair| {
                    let (a, b) = (pair[0].opacity.clamp(0.0, 1.0), pair[1].opacity.clamp(0.0, 1.0));
                    format!("{}-{} [expr] colorchannelmixer@o{name} aa {}+({})*TI", num(start + pair[0].t), num(start + pair[1].t), num(a), num(b - a))
                })
                .collect();
            let last = self.motion[self.motion.len() - 1];
            commands.push(format!("{} colorchannelmixer@o{name} aa {}", num(start + last.t), num(last.opacity.clamp(0.0, 1.0))));
            f.push(format!("sendcmd=c='{}',colorchannelmixer@o{name}=aa={}", commands.join(";"), num(still.opacity.clamp(0.0, 1.0))));
        } else if still.opacity < 1.0 {
            f.push(format!("colorchannelmixer=aa={}", num(still.opacity.clamp(0.0, 1.0))));
        }
        if self.flip_h {
            f.push("hflip".into());
        }
        if self.flip_v {
            f.push("vflip".into());
        }
        let turn = still.rotation.rem_euclid(360.0);
        if let Some(angle) = turning {
            f.push(format!("rotate='{angle}':ow='hypot(iw,ih)':oh='hypot(iw,ih)':c=none"));
        } else if turn > 1e-6 && (360.0 - turn) > 1e-6 {
            let a = num(still.rotation.to_radians());
            f.push(format!("rotate={a}:ow=rotw({a}):oh=roth({a}):c=none"));
        }
        if self.fade_in > 0.0 {
            f.push(format!("fade=t=in:st={}:d={}:alpha=1", num(start), num(self.fade_in.min(duration))));
        }
        if self.fade_out > 0.0 {
            let d = self.fade_out.min(duration);
            f.push(format!("fade=t=out:st={}:d={}:alpha=1", num(start + duration - d), num(d)));
        }
        // Last, as everything before it needs a size that stays the same.
        if let Some(scale) = motion_expr(&self.motion, start, |m| m.scale) {
            f.push(format!("scale=w='max(2,iw*({scale}))':h='max(2,ih*({scale}))':eval=frame"));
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
    /// Seconds the picture stays after its end, while the next one comes in over it.
    #[serde(default)]
    pub hold: f64,
    /// Sound: less background noise.
    #[serde(default)]
    pub denoise: bool,
    /// Sound: quiet and loud parts closer together.
    #[serde(default)]
    pub even: bool,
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
    #[serde(default)]
    pub captions: Option<Captions>,
}

/// Captions as pictures of one size drawn at one place, each for a while.
/// They are one input to FFmpeg however many there are: a list for its
/// concat reader, with `blank` in between.
#[derive(Deserialize, Debug, Clone)]
pub struct Captions {
    pub x: f64,
    pub y: f64,
    pub blank: String,
    pub frames: Vec<CaptionFrame>,
    /// The list file, once written.
    #[serde(skip)]
    pub list: Option<PathBuf>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct CaptionFrame {
    pub source: String,
    pub start: f64,
    pub end: f64,
}

/// The concat list that shows each picture (by index) from its start to its end.
pub fn caption_list(captions: &Captions, total: f64, file_of: impl Fn(&str) -> String) -> String {
    let mut list = String::from("ffconcat version 1.0\n");
    let mut show = |source: &str, seconds: f64| {
        if seconds > 0.0005 {
            list.push_str(&format!("file '{}'\nduration {}\n", file_of(source).replace('\\', "/").replace('\'', "'\\''"), num(seconds)));
        }
    };
    let mut at = 0.0;
    for frame in &captions.frames {
        let start = frame.start.max(at);
        let end = frame.end.min(total);
        if end - start < 0.001 {
            continue;
        }
        show(&captions.blank, start - at);
        show(&frame.source, end - start);
        at = end;
    }
    show(&captions.blank, (total - at).max(0.0) + 1.0);
    // The reader ignores the last length unless something follows.
    list.push_str(&format!("file '{}'\n", file_of(&captions.blank).replace('\\', "/").replace('\'', "'\\''")));
    list
}

fn num(v: f64) -> String {
    let s = format!("{v:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-" { "0".into() } else { s.to_string() }
}

/// As `num`, for slopes: small ones still add up over a long clip.
fn precise(v: f64) -> String {
    format!("{v:.8}")
}

/// `atempo` takes 0.5 to 2 per filter; other speeds chain several.
fn atempo(speed: f64) -> Vec<String> {
    // A project file can say anything; the loop below never ends for zero and less.
    let mut s = speed.max(0.01);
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

const GRAPH: &str = "-filter_complex";
/// Windows takes about 32,000 characters for a whole command.
const LONG_GRAPH: usize = 16_000;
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
            args.extend(["-loop".into(), "1".into(), "-framerate".into(), num(fps), "-t".into(), num(clip.duration() + clip.hold + 0.1)]);
        }
        args.extend(LOCAL_ONLY.map(String::from));
        args.extend(["-i".into(), clip.source.clone()]);
    }
    let captions = project.captions.as_ref().filter(|_| !audio_only).and_then(|c| c.list.as_ref().map(|list| (c, list)));
    if let Some((_, list)) = captions {
        args.extend(["-f".into(), "concat".into(), "-safe".into(), "0".into(), "-i".into(), list.display().to_string()]);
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
                format!("trim=duration={},setpts=PTS-STARTPTS+{}/TB", num(clip.duration() + clip.hold), num(clip.start))
            } else {
                // Held clips play on, or show their last frame when the file ends.
                let hold = if clip.hold > 0.0 { format!(",tpad=stop_mode=clone:stop_duration={}", num(clip.hold * clip.speed.max(0.01))) } else { String::new() };
                format!(
                    "trim=start={}:end={}{hold},setpts=(PTS-STARTPTS)/{}+{}/TB",
                    num(clip.in_point),
                    num(clip.out + clip.hold * clip.speed.max(0.01)),
                    num(clip.speed.max(0.01)),
                    num(clip.start)
                )
            };
            let enable = format!("enable='between(t,{},{})'", num(clip.start), num(clip.start + clip.duration() + clip.hold));
            if let Some(g) = &clip.geometry {
                let look = g.filters(clip.start, clip.duration(), k).join(",");
                let (cx, cy) = g.center(clip.start);
                let quoted = |s: String, side: &str| if s.contains('(') { format!("'{s}-{side}/2'") } else { format!("{s}-{side}/2") };
                graph.push(format!("[{i}:v]{timing},fps={},{look}[v{k}]", num(fps)));
                graph.push(format!(
                    "[base{k}][v{k}]overlay=x={}:y={}:eof_action=pass:{enable}[base{}]",
                    quoted(cx, "w"),
                    quoted(cy, "h"),
                    k + 1
                ));
            } else {
                graph.push(format!("[{i}:v]{timing},fps={},{fit}[v{k}]", num(fps)));
                graph.push(format!("[base{k}][v{k}]overlay=eof_action=pass:{enable}[base{}]", k + 1));
            }
        }
        let mut last = video.len();
        if let Some((captions, _)) = captions {
            graph.push(format!("[{}:v]fps={},format=rgba[captions]", project.clips.len(), num(fps)));
            graph.push(format!("[base{last}][captions]overlay=x={}:y={}:eof_action=pass[base{}]", num(captions.x), num(captions.y), last + 1));
            last += 1;
        }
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
                if clip.denoise {
                    chain.push("highpass=f=80,afftdn=nr=16:nf=-40".into());
                }
                if clip.even {
                    chain.push("dynaudnorm=f=250:g=11:m=20:p=0.9".into());
                }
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

    args.extend([GRAPH.into(), graph.join(";")]);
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

/// A graph too long for the command line, in a file that goes away with this.
struct LongGraph(Option<PathBuf>);

impl LongGraph {
    fn shorten(ffmpeg: &Path, args: &mut [String], id: &str) -> AppResult<Self> {
        let Some(at) = args.iter().position(|a| a == GRAPH).filter(|at| args[at + 1].len() > LONG_GRAPH) else { return Ok(Self(None)) };
        let file = std::env::temp_dir().join(format!("creacore-{id}-graph.txt"));
        std::fs::write(&file, &args[at + 1])?;
        // FFmpeg 7 reads any option from a file with a slash; versions before it have an option of their own.
        let mut command = Command::new(ffmpeg);
        command.arg("-version").stdin(Stdio::null());
        hide_window(&mut command);
        let version = String::from_utf8_lossy(&command.output()?.stdout).split_whitespace().nth(2).unwrap_or_default().trim_start_matches('n').to_string();
        let old = version.split('.').next().and_then(|v| v.parse::<u32>().ok()).is_some_and(|v| v < 7);
        args[at] = if old { "-filter_complex_script" } else { "-/filter_complex" }.into();
        args[at + 1] = file.display().to_string();
        Ok(Self(Some(file)))
    }
}

impl Drop for LongGraph {
    fn drop(&mut self) {
        if let Some(file) = &self.0 {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// Writes the caption pictures (each once) and their list to the temporary folder.
fn write_captions(captions: &Captions, total: f64, id: &str, written: &mut Vec<PathBuf>) -> AppResult<PathBuf> {
    use base64::Engine;
    let mut files: HashMap<&str, String> = HashMap::new();
    for source in std::iter::once(&captions.blank).chain(captions.frames.iter().map(|f| &f.source)) {
        if files.contains_key(source.as_str()) {
            continue;
        }
        let data = source.strip_prefix("data:image/png;base64,").ok_or_else(|| AppError::InvalidArgument("a caption is not a picture".into()))?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| AppError::InvalidArgument(format!("caption picture: {e}")))?;
        let file = std::env::temp_dir().join(format!("creacore-{id}-caption-{}.png", files.len()));
        written.push(file.clone());
        std::fs::write(&file, bytes)?;
        files.insert(source, file.display().to_string());
    }
    let list = std::env::temp_dir().join(format!("creacore-{id}-captions.txt"));
    written.push(list.clone());
    std::fs::write(&list, caption_list(captions, total, |source| files.get(source).cloned().unwrap_or_default()))?;
    Ok(list)
}

/// A stretch of a file's sound as 16 kHz mono, 16-bit samples: what speech recognition reads.
pub fn speech_samples(ffmpeg: &Path, path: &Path, start: f64, seconds: f64) -> AppResult<Vec<u8>> {
    refuse_playlist(path)?;
    let mut command = Command::new(ffmpeg);
    command
        .args(["-hide_banner", "-loglevel", "error", "-ss", &num(start.max(0.0)), "-t", &num(seconds.clamp(0.0, 6.0 * 3600.0))])
        .args(LOCAL_ONLY)
        .arg("-i")
        .arg(path)
        .args(["-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"])
        .stdin(Stdio::null());
    hide_window(&mut command);
    let output = command.output()?;
    if !output.status.success() {
        let text = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::Command(text.lines().last().unwrap_or("FFmpeg could not read the sound").to_string()));
    }
    Ok(output.stdout)
}

/// Running exports by id, so they can be cancelled.
#[derive(Default, Clone)]
pub struct Exports {
    running: Arc<Mutex<HashMap<String, Export>>>,
}

#[derive(Default)]
struct Export {
    /// FFmpeg, once it runs.
    child: Option<Child>,
    cancelled: bool,
}

impl Export {
    fn cancel(&mut self) {
        self.cancelled = true;
        if let Some(child) = &mut self.child {
            let _ = child.kill();
        }
    }
}

/// An export from its first step to its last, taken off the list when it is dropped.
struct Started<'a> {
    exports: &'a Exports,
    id: &'a str,
}

impl Started<'_> {
    fn with<T>(&self, f: impl FnOnce(&mut Export) -> T) -> T {
        f(self.exports.list().entry(self.id.to_string()).or_default())
    }
}

impl Drop for Started<'_> {
    fn drop(&mut self) {
        self.exports.list().remove(self.id);
    }
}

impl Exports {
    fn list(&self) -> std::sync::MutexGuard<'_, HashMap<String, Export>> {
        self.running.locked()
    }

    fn start<'a>(&'a self, id: &'a str) -> AppResult<Started<'a>> {
        match self.list().entry(id.to_string()) {
            std::collections::hash_map::Entry::Occupied(_) => return Err(AppError::InvalidArgument("this export is already running".into())),
            std::collections::hash_map::Entry::Vacant(place) => place.insert(Export::default()),
        };
        Ok(Started { exports: self, id })
    }

    pub fn cancel(&self, id: &str) {
        if let Some(export) = self.list().get_mut(id) {
            export.cancel();
        }
    }

    /// For when the app closes: FFmpeg must not go on without it. Waits a moment, so that unfinished files are deleted.
    pub fn cancel_all(&self) {
        let began = std::time::Instant::now();
        loop {
            let mut list = self.list();
            list.values_mut().for_each(Export::cancel);
            let none = list.is_empty();
            drop(list);
            if none || began.elapsed() > std::time::Duration::from_millis(1500) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// Renders into a temporary file next to `output`, then moves it into
    /// place, so exporting over a source of the edit works and a failed
    /// export leaves nothing behind. `progress` gets 0 to 1.
    pub fn run(&self, ffmpeg: &Path, project: &ExportProject, output: &Path, id: &str, progress: impl Fn(f64) + Send + 'static) -> AppResult<()> {
        let started = self.start(id)?;
        // Drawn text comes along as a picture (data URL), not as a file.
        for clip in project.clips.iter().filter(|c| !c.source.starts_with("data:image/png;base64,")) {
            refuse_playlist(Path::new(&clip.source))?;
        }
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
        let total = project.duration.max(0.04);
        if let Some(captions) = project.captions.as_mut() {
            match write_captions(captions, total, id, &mut written) {
                Ok(list) => captions.list = Some(list),
                Err(error) => {
                    cleanup(&written);
                    return Err(error);
                }
            }
        }
        let result = build_args(&project, &temp).and_then(|args| started.render(ffmpeg, args, total, output, &temp, progress));
        cleanup(&written);
        result
    }

    /// A small copy of a video that plays smoothly, and in the webview
    /// whatever its format. `folder` keeps them by path, size and change time.
    pub fn preview_copy(&self, ffmpeg: &Path, path: &Path, folder: &Path, make: bool, id: &str, progress: impl Fn(f64) + Send + 'static) -> AppResult<Option<PathBuf>> {
        refuse_playlist(path)?;
        let output = folder.join(crate::video_analysis::cache_name(path, "mp4")?);
        if output.exists() {
            return Ok(Some(output));
        }
        if !make {
            return Ok(None);
        }
        let started = self.start(id)?;
        std::fs::create_dir_all(folder)?;
        // Copies of a month ago make room.
        for old in std::fs::read_dir(folder)?.flatten() {
            let age = old.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
            if age.is_some_and(|a| a.as_secs() > 30 * 24 * 3600) {
                let _ = std::fs::remove_file(old.path());
            }
        }
        let info = probe(ffmpeg, path)?;
        let temp = output.with_extension("part.mp4");
        let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-y", LOCAL_ONLY[0], LOCAL_ONLY[1], "-i"].map(String::from).to_vec();
        args.push(path.display().to_string());
        // A key frame every half second or so makes jumping around quick.
        args.extend(
            ["-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='min(960,iw)':-2,setsar=1", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-g", "12", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"]
                .map(String::from),
        );
        args.push(temp.display().to_string());
        started.render(ffmpeg, args, info.duration.max(0.04), &output, &temp, progress)?;
        Ok(Some(output))
    }

}

impl Started<'_> {
    fn render(&self, ffmpeg: &Path, mut args: Vec<String>, total: f64, output: &Path, temp: &Path, progress: impl Fn(f64) + Send + 'static) -> AppResult<()> {
        let graph = LongGraph::shorten(ffmpeg, &mut args, self.id)?;
        let mut command = Command::new(ffmpeg);
        command.args(&args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        hide_window(&mut command);
        let mut child = command.spawn()?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let reader = std::thread::spawn(move || {
            let Some(stdout) = stdout else { return };
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
                    progress((us / 1e6 / total).clamp(0.0, 1.0));
                }
            }
        });
        let errors = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut stderr) = stderr {
                let _ = std::io::Read::read_to_end(&mut stderr, &mut bytes);
            }
            String::from_utf8_lossy(&bytes).into_owned()
        });
        self.with(|export| {
            export.child = Some(child);
            // Asked for while FFmpeg was not there yet.
            if export.cancelled {
                export.cancel();
            }
        });
        let status = loop {
            if let Some(status) = self.with(|export| export.child.as_mut().map(Child::try_wait).transpose())?.flatten() {
                break status;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        };
        drop(graph);
        let _ = reader.join();
        let stderr = errors.join().unwrap_or_default();
        let cancelled = self.with(|export| export.cancelled);
        if cancelled || !status.success() {
            let _ = std::fs::remove_file(temp);
            let line = stderr.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("ffmpeg failed");
            return Err(if cancelled { AppError::Cancelled } else { AppError::Command(line.to_string()) });
        }
        // Replaces an older file in one step, so that one stays when this fails.
        if let Err(error) = std::fs::rename(temp, output) {
            let _ = std::fs::remove_file(temp);
            return Err(error.into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn captions() -> Captions {
        serde_json::from_str(r#"{"x":10,"y":80,"blank":"b","frames":[{"source":"one","start":1,"end":2},{"source":"two","start":2,"end":3.5}]}"#).unwrap()
    }

    #[test]
    fn lists_captions_with_gaps() {
        let list = caption_list(&captions(), 5.0, |s| format!("C:\\it's\\{s}.png"));
        let shown: Vec<&str> = list.lines().skip(1).collect();
        assert_eq!(shown[..4], ["file 'C:/it'\\''s/b.png'", "duration 1", "file 'C:/it'\\''s/one.png'", "duration 1"]);
        assert_eq!(shown[4..], ["file 'C:/it'\\''s/two.png'", "duration 1.5", "file 'C:/it'\\''s/b.png'", "duration 2.5", "file 'C:/it'\\''s/b.png'"]);
    }

    /// Renders with a real FFmpeg: `cargo test captions_render -- --ignored`, with ffmpeg on the PATH.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn captions_render() {
        let ffmpeg = Path::new("ffmpeg");
        let dir = tempfile::tempdir().unwrap();
        let picture = |color: &str| {
            let file = dir.path().join(format!("{}.png", color.replace('@', "_")));
            assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", &format!("color=c={color}:s=40x20,format=rgba"), "-frames:v", "1"]).arg(&file).status().unwrap().success());
            use base64::Engine;
            format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(file).unwrap()))
        };
        let project: ExportProject = serde_json::from_value(serde_json::json!({
            "width": 100, "height": 100, "fps": 10, "duration": 4,
            "clips": [{ "source": picture("blue"), "kind": "image", "layer": 0, "start": 0, "in": 0, "out": 4, "speed": 1, "volume": 1 }],
            "captions": { "x": 30, "y": 50, "blank": picture("black@0"), "frames": [{ "source": picture("red"), "start": 1, "end": 2 }, { "source": picture("white"), "start": 2, "end": 3 }] }
        }))
        .unwrap();
        let output = dir.path().join("out.mp4");
        Exports::default().run(ffmpeg, &project, &output, "caption-test", |_| {}).unwrap();
        let pixel = |t: &str| {
            let raw = Command::new(ffmpeg).args(["-loglevel", "error", "-ss", t, "-i"]).arg(&output).args(["-frames:v", "1", "-vf", "crop=2:2:50:60", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]).output().unwrap().stdout;
            [raw[0] > 128, raw[1] > 128, raw[2] > 128]
        };
        assert_eq!([pixel("0.5"), pixel("1.5"), pixel("2.5"), pixel("3.5")], [[false, false, true], [true, false, false], [true, true, true], [false, false, true]]);
    }

    /// `cargo test effects_render -- --ignored`: a half red, half green picture without its green, over blue.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn effects_render() {
        let ffmpeg = Path::new("ffmpeg");
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, graph: &str| {
            let file = dir.path().join(name);
            assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", graph, "-frames:v", "1"]).arg(&file).status().unwrap().success());
            file.display().to_string()
        };
        let place = |extra: serde_json::Value| {
            let mut g = serde_json::json!({ "width": 200, "height": 200, "cx": 100, "cy": 100 });
            g.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            g
        };
        let clip = |source: String, layer: u32, geometry: serde_json::Value| serde_json::json!({ "source": source, "kind": "image", "layer": layer, "start": 0, "in": 0, "out": 1, "speed": 1, "volume": 1, "geometry": geometry });
        let picture = make("p.png", "color=c=0xc83c32:s=100x200,format=rgb24,pad=200:200:0:0:color=0x2fb14a");
        let blue = make("b.png", "color=c=blue:s=200x200,format=rgb24");
        // As `keyVector` gives for #2fb14a with strength 0.4 and softness 0.15; the tone swaps red and green.
        let key = serde_json::json!([6.0, -9.0, 3.0, 4.0]);
        let look = place(serde_json::json!({ "key": key, "tone": [0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0.1], "sharpen": 0.5, "vignette": 1.0 }));
        let project: ExportProject = serde_json::from_value(serde_json::json!({ "width": 200, "height": 200, "fps": 10, "duration": 1, "clips": [clip(blue, 0, place(serde_json::json!({}))), clip(picture, 1, look)] })).unwrap();
        let output = dir.path().join("out.mp4");
        Exports::default().run(ffmpeg, &project, &output, "effects-test", |_| {}).unwrap();
        let pixel = |x: u32, y: u32| {
            let raw = Command::new(ffmpeg).arg("-loglevel").arg("error").arg("-i").arg(&output).args(["-frames:v", "1", "-vf", &format!("crop=2:2:{x}:{y}"), "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]).output().unwrap().stdout;
            [raw[0] as i32, raw[1] as i32, raw[2] as i32]
        };
        let (middle, corner, gone) = (pixel(90, 100), pixel(4, 4), pixel(150, 100));
        assert!((middle[0] - 60).abs() < 15 && (middle[1] - 200).abs() < 15 && (middle[2] - 75).abs() < 15, "{middle:?}");
        assert!(corner[1] < 40, "{corner:?}");
        assert!(gone[2] > 230 && gone[1] < 25, "{gone:?}");
    }

    /// `cargo test motion_render -- --ignored`: a red square that moves, grows and fades in over a held blue one.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn motion_render() {
        let ffmpeg = Path::new("ffmpeg");
        let dir = tempfile::tempdir().unwrap();
        let source = |color: &str| {
            let file = dir.path().join(format!("{color}.mp4"));
            assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", &format!("color=c={color}:s=100x100:r=10:d=2")]).arg(&file).status().unwrap().success());
            file.display().to_string()
        };
        let point = |t: f64, cx: f64, scale: f64, opacity: f64| serde_json::json!({ "t": t, "cx": cx, "cy": 50, "scale": scale, "rotation": 0, "opacity": opacity });
        // Enough points to need a file for the graph.
        let mut points = vec![point(0.0, 0.0, 0.5, 0.0), point(1.0, 50.0, 1.0, 1.0)];
        points.extend((1..200).map(|i| point(1.0 + i as f64 / 200.0, 50.0 + (i % 2) as f64 * 0.5, 1.0 - (i % 2) as f64 * 0.01, 1.0)));
        let geometry = |size: u32, motion: serde_json::Value| serde_json::json!({ "width": size, "height": size, "cx": 50, "cy": 50, "motion": motion });
        let project: ExportProject = serde_json::from_value(serde_json::json!({
            "width": 100, "height": 100, "fps": 10, "duration": 4,
            "clips": [
                { "source": source("blue"), "kind": "video", "layer": 0, "start": 0, "in": 0, "out": 2, "speed": 1, "volume": 1, "hold": 1, "geometry": geometry(100, serde_json::json!([])) },
                { "source": source("red"), "kind": "video", "layer": 0, "start": 2, "in": 0, "out": 2, "speed": 1, "volume": 1, "geometry": geometry(40, serde_json::Value::Array(points)) }
            ]
        }))
        .unwrap();
        assert!(build_args(&project, Path::new("o.mp4")).unwrap().iter().any(|a| a.len() > LONG_GRAPH));
        let output = dir.path().join("out.mp4");
        Exports::default().run(ffmpeg, &project, &output, "motion-test", |_| {}).unwrap();
        assert!(!std::env::temp_dir().join("creacore-motion-test-graph.txt").exists());
        let pixel = |t: &str, x: u32| {
            let raw = Command::new(ffmpeg).args(["-loglevel", "error", "-ss", t, "-i"]).arg(&output).args(["-frames:v", "1", "-vf", &format!("crop=2:2:{x}:50"), "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"]).output().unwrap().stdout;
            [raw[0], raw[1], raw[2]]
        };
        // Half way: at 25, half faded, over the held blue.
        let [r, _, b] = pixel("2.5", 25);
        assert!((90..170).contains(&r) && (90..170).contains(&b), "{r} {b}");
        assert!(pixel("2.5", 60)[2] > 200);
        // In place, blue gone.
        assert!(pixel("3.5", 50)[0] > 200);
        assert_eq!(pixel("3.5", 5).map(|v| v > 40), [false; 3]);
    }

    /// `cargo test preview_copy -- --ignored`
    #[test]
    #[ignore = "needs FFmpeg"]
    fn makes_a_preview_copy() {
        let ffmpeg = Path::new("ffmpeg");
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("in.mkv");
        assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=1921x1081:r=25:d=2", "-f", "lavfi", "-i", "sine=d=2", "-c:v", "ffv1", "-c:a", "pcm_s16le"]).arg(&input).status().unwrap().success());
        let folder = dir.path().join("copies");
        let exports = Exports::default();
        assert_eq!(exports.preview_copy(ffmpeg, &input, &folder, false, "copy", |_| {}).unwrap(), None);
        let copy = exports.preview_copy(ffmpeg, &input, &folder, true, "copy", |_| {}).unwrap().unwrap();
        let info = probe(ffmpeg, &copy).unwrap();
        assert_eq!((info.width, info.height, info.has_audio), (960, 540, true));
        assert!((info.duration - 2.0).abs() < 0.1);
        assert_eq!(exports.preview_copy(ffmpeg, &input, &folder, false, "copy", |_| {}).unwrap(), Some(copy));
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
    }

    /// `cargo test sound_cleanup -- --ignored`: the filters exist and give sound.
    #[test]
    #[ignore = "needs FFmpeg"]
    fn sound_cleanup() {
        let ffmpeg = Path::new("ffmpeg");
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("in.wav");
        // Quiet, then loud.
        assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=8", "-af", "volume='if(lt(t,4),0.15,1)':eval=frame"]).arg(&input).status().unwrap().success());
        let noise = dir.path().join("noise.wav");
        assert!(Command::new(ffmpeg).args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", "anoisesrc=a=0.01:d=8:c=white:seed=1"]).arg(&noise).status().unwrap().success());
        let clean = |input: &Path, name: &str| {
            let project: ExportProject = serde_json::from_value(serde_json::json!({
                "width": 100, "height": 100, "fps": 10, "duration": 8,
                "clips": [{ "source": input.display().to_string(), "kind": "audio", "layer": 0, "start": 0, "in": 0, "out": 8, "speed": 1, "volume": 1, name: true }]
            }))
            .unwrap();
            let output = dir.path().join(format!("{name}.wav"));
            Exports::default().run(ffmpeg, &project, &output, &format!("sound-{name}"), |_| {}).unwrap();
            output
        };
        let output = clean(&input, "even");
        let quiet = clean(&noise, "denoise");
        let level = |file: &Path, start: &str| {
            let raw = Command::new(ffmpeg).args(["-loglevel", "error", "-ss", start, "-t", "1", "-i"]).arg(file).args(["-ac", "1", "-f", "s16le", "pipe:1"]).output().unwrap().stdout;
            let samples: Vec<f64> = raw.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f64).collect();
            (samples.iter().map(|s| s * s).sum::<f64>() / samples.len() as f64).sqrt()
        };
        let before = level(&input, "6") / level(&input, "1.5");
        let after = level(&output, "6") / level(&output, "1.5");
        assert!(before > 6.0 && after < before / 2.0 && after > 0.2, "{before} {after}");
        let (noisy, cleaned) = (level(&noise, "5"), level(&quiet, "5"));
        assert!(cleaned < noisy / 2.0, "{noisy} {cleaned}");
    }

    /// Stands for FFmpeg: a program that goes on until it is stopped.
    fn endless() -> (PathBuf, Vec<String>) {
        if cfg!(windows) {
            let system = std::env::var_os("SystemRoot").map_or_else(|| "C:\\Windows".into(), PathBuf::from);
            (system.join("System32").join("ping.exe"), ["-n", "60", "127.0.0.1"].map(String::from).to_vec())
        } else {
            ("sleep".into(), vec!["60".into()])
        }
    }

    #[test]
    fn exports_stop_when_cancelled() {
        let dir = tempfile::tempdir().unwrap();
        let (program, args) = endless();
        let (output, temp) = (dir.path().join("a.mp4"), dir.path().join("a.part.mp4"));
        let exports = Exports::default();
        let render = || {
            let started = exports.start("x").unwrap();
            assert!(exports.start("x").is_err(), "the same export twice");
            std::fs::write(&temp, "half").unwrap();
            started.render(&program, args.clone(), 1.0, &output, &temp, |_| {})
        };
        let began = std::time::Instant::now();
        std::thread::scope(|s| {
            let running = s.spawn(render);
            while exports.list().get("x").is_none_or(|e| e.child.is_none()) {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            exports.cancel("x");
            assert!(matches!(running.join().unwrap(), Err(AppError::Cancelled)));
        });
        assert!(!temp.exists() && !output.exists() && exports.list().is_empty());

        // Before FFmpeg runs.
        let early = exports.start("y").unwrap();
        exports.cancel("y");
        assert!(matches!(early.render(&program, args.clone(), 1.0, &output, &temp, |_| {}), Err(AppError::Cancelled)));
        drop(early);

        // When the app closes.
        std::thread::scope(|s| {
            let running = s.spawn(render);
            while exports.list().is_empty() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            exports.cancel_all();
            assert!(running.join().unwrap().is_err() && !temp.exists());
        });
        assert!(began.elapsed() < std::time::Duration::from_secs(20));
    }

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
        assert_eq!(atempo(0.0), atempo(0.01));
        assert_eq!(atempo(-1.0), atempo(0.01));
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
            hold: 0.0,
            denoise: false,
            even: false,
        };
        let mut sound = clip("audio", 0, 0.0, 2.0);
        sound.eq = Some(Equalizer { low: 6.0, mid: 0.0, high: -3.0 });
        let project = ExportProject { width: 1280, height: 720, fps: 30.0, duration: 8.0, clips: vec![clip("video", 0, 0.0, 2.0), sound, clip("image", 1, 2.0, 1.0)], captions: None };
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
            key: Some([1.0, -8.0, 1.0, 5.0]),
            tone: None,
            sharpen: 0.0,
            vignette: 0.5,
            fade_in: 1.0,
            fade_out: 0.5,
            motion: vec![],
        });
        let project = ExportProject { width: 1280, height: 720, fps: 30.0, duration: 8.0, clips: vec![placed], captions: None };
        let args = build_args(&project, Path::new("out.mp4")).unwrap();
        let graph = &args[args.iter().position(|a| a == "-filter_complex").unwrap() + 1];
        assert!(graph.contains("crop=w=iw*0.8:h=ih*1:x=iw*0.1:y=ih*0,scale=640:360,setsar=1,format=rgba"), "{graph}");
        assert!(graph.contains("lutrgb=r='clip((val-127.5)*1.5+127.5,0,255)'"), "{graph}");
        assert!(graph.contains("colorchannelmixer=ar=0.25000000:ag=-2.00000000:ab=0.25000000:aa=1.25000000,lutrgb=a='clip(val*4,0,maxval)'"), "{graph}");
        assert!(graph.contains("alphamerge,format=rgba,gblur="), "{graph}");
        assert!(graph.contains("gblur=sigma=3,colorchannelmixer=aa=0.5,hflip,rotate=1.5708:ow=rotw(1.5708):oh=roth(1.5708):c=none"), "{graph}");
        assert!(graph.contains("fade=t=in:st=2:d=1:alpha=1,fade=t=out:st=5.5:d=0.5:alpha=1"), "{graph}");
        assert!(graph.contains("overlay=x=900-w/2:y=200-h/2:eof_action=pass"), "{graph}");
        let audio = build_args(&project, Path::new("out.mp3")).unwrap();
        assert!(!audio.contains(&"[vout]".to_string()));
        assert!(build_args(&project, Path::new("out.xyz")).is_err());
    }
}
