//! Universal file converter.
//!
//! Formats are nodes of a graph; every handler adds edges for the
//! conversions it can do, each with a cost. Converting A to B is a cheapest
//! path search (Dijkstra), so `.heic` to `.ico` can run as
//! HEIC → PNG (ImageMagick) → ICO (built-in) when no single tool does both.
//! Intermediate files live in a temporary folder; the result is written next
//! to nothing until every step succeeded.

pub mod formats;
pub mod handlers;
pub mod pdf;

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::util::Locked;
use formats::Format;
use handlers::{Edge, HandlerId, Programs, Tool};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub from: &'static str,
    pub to: &'static str,
    pub handler: HandlerId,
    pub handler_label: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub format: Format,
    pub steps: Vec<Step>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub formats: &'static [Format],
    pub tools: Vec<Tool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Converted {
    pub output: String,
    pub steps: Vec<Step>,
}

/// Cheapest paths from `from` to every reachable format. Fewer steps win ties.
pub fn shortest_paths(edges: &[Edge], from: &str) -> HashMap<&'static str, Vec<Step>> {
    let mut best: HashMap<&'static str, (u32, Vec<Step>)> = HashMap::new();
    let mut queue: BinaryHeap<Reverse<(u32, usize, &'static str)>> = BinaryHeap::new();
    let start = formats::by_id(from).map(|f| f.id).unwrap_or("");
    if start.is_empty() {
        return HashMap::new();
    }
    best.insert(start, (0, Vec::new()));
    queue.push(Reverse((0, 0, start)));
    while let Some(Reverse((cost, len, node))) = queue.pop() {
        let Some((known, path)) = best.get(node).cloned() else { continue };
        if cost > known || len > path.len() {
            continue;
        }
        for edge in edges.iter().filter(|e| e.from == node) {
            let next_cost = cost + edge.cost;
            let better = match best.get(edge.to) {
                None => true,
                Some((c, p)) => next_cost < *c || (next_cost == *c && path.len() + 1 < p.len()),
            };
            if better {
                let mut next_path = path.clone();
                next_path.push(Step { from: edge.from, to: edge.to, handler: edge.handler, handler_label: edge.handler.label() });
                queue.push(Reverse((next_cost, next_path.len(), edge.to)));
                best.insert(edge.to, (next_cost, next_path));
            }
        }
    }
    best.remove(start);
    best.into_iter().map(|(k, (_, p))| (k, p)).collect()
}

/// Caches program detection; `refresh` looks again (after installing a tool).
#[derive(Default)]
pub struct Converter {
    programs: Mutex<Option<Programs>>,
}

impl Converter {
    pub fn programs(&self, refresh: bool) -> Programs {
        let mut guard = self.programs.locked();
        if refresh || guard.is_none() {
            *guard = Some(Programs::detect());
        }
        guard.clone().unwrap_or_default()
    }

    pub fn catalog(&self, refresh: bool) -> Catalog {
        Catalog { formats: formats::FORMATS, tools: self.programs(refresh).tools() }
    }

    pub fn targets(&self, source: &Path) -> Vec<Target> {
        let Some(from) = formats::from_path(source) else { return Vec::new() };
        let programs = self.programs(false);
        let mut targets: Vec<Target> = shortest_paths(&programs.edges(), from.id)
            .into_iter()
            .filter_map(|(id, steps)| formats::by_id(id).map(|format| Target { format: *format, steps }))
            .collect();
        targets.sort_by(|a, b| a.format.category.cmp(b.format.category).then(a.format.label.cmp(b.format.label)));
        targets
    }

    /// Converts `source` into `target`; the target's extension picks the format.
    pub fn convert(&self, source: &Path, target: &Path, overwrite: bool) -> AppResult<Converted> {
        let from = formats::from_path(source)
            .ok_or_else(|| AppError::InvalidArgument(format!("unknown source format: {}", source.display())))?;
        let to = formats::from_path(target)
            .ok_or_else(|| AppError::InvalidArgument(format!("unknown target format: {}", target.display())))?;
        if !source.is_file() {
            return Err(AppError::InvalidArgument(format!("{} does not exist", source.display())));
        }
        if target.exists() && !overwrite && !same_path(source, target) {
            return Err(AppError::InvalidArgument(format!("{} already exists", target.display())));
        }
        let programs = self.programs(false);
        let steps = if from.id == to.id {
            Vec::new()
        } else {
            shortest_paths(&programs.edges(), from.id)
                .remove(to.id)
                .ok_or_else(|| AppError::Command(format!("no converter can turn {} into {}", from.label, to.label)))?
        };
        let work = tempfile::tempdir()?;
        let mut current: PathBuf = source.to_path_buf();
        for (i, step) in steps.iter().enumerate() {
            let ext = formats::by_id(step.to).map(|f| f.extensions[0]).unwrap_or(step.to);
            let next = work.path().join(format!("step{i}.{ext}"));
            programs
                .run(step.handler, &current, step.from, &next, step.to)
                .map_err(|e| AppError::Command(format!("{} to {} with {}: {e}", step.from, step.to, step.handler.label())))?;
            current = next;
        }
        if steps.is_empty() {
            std::fs::copy(source, work.path().join("copy"))?;
            current = work.path().join("copy");
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        put(&current, target, overwrite || same_path(source, target))?;
        Ok(Converted { output: target.display().to_string(), steps })
    }
}

/// Copies the result to its place, whole or not at all: an older file stays when the disk is full.
fn put(made: &Path, target: &Path, overwrite: bool) -> AppResult<()> {
    use crate::storage::atomic;
    let copy = |to: &Path| std::fs::copy(made, to).map(drop);
    if overwrite {
        return Ok(atomic::replace_with(target, copy)?);
    }
    // A conversion can take a while: what was put there in the meantime stays.
    atomic::create_with(target, copy).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => AppError::InvalidArgument(format!("{} already exists", target.display())),
        _ => e.into(),
    })
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_result_replaces_a_file_whole_or_not_at_all() {
        let dir = tempfile::tempdir().unwrap();
        let (made, target) = (dir.path().join("made"), dir.path().join("a.txt"));
        std::fs::write(&target, "old").unwrap();
        // Cannot be read, as when copying breaks off.
        assert!(put(&made, &target, true).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"old");
        assert!(put(&made, &dir.path().join("b.txt"), false).is_err());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        std::fs::write(&made, "new").unwrap();
        assert!(put(&made, &target, false).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"old");
        put(&made, &target, true).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");
    }

    #[test]
    fn finds_multi_step_paths() {
        let programs = Programs { magick: Some(PathBuf::from("magick")), ..Default::default() };
        let paths = shortest_paths(&programs.edges(), "heic");
        // ICO is reachable directly through ImageMagick (cost 2).
        assert_eq!(paths["ico"].len(), 1);
        // TOML is not an image.
        assert!(!paths.contains_key("toml"));
        let data = shortest_paths(&programs.edges(), "csv");
        let steps: Vec<_> = data["yaml"].iter().map(|s| (s.from, s.to)).collect();
        assert_eq!(steps, [("csv", "json"), ("json", "yaml")]);
    }

    #[test]
    fn prefers_lossless_and_built_in_routes() {
        let route = |programs: &Programs, from: &str, to: &str| -> Vec<(&str, &str)> {
            shortest_paths(&programs.edges(), from)[to].iter().map(|s| (s.from, s.to)).collect()
        };
        let builtin = Programs::default();
        assert_eq!(route(&builtin, "svg", "jpeg"), [("svg", "png"), ("png", "jpeg")]);
        assert_eq!(route(&builtin, "md", "pdf"), [("md", "txt"), ("txt", "pdf")]);
        let ffmpeg = Programs { ffmpeg: Some(PathBuf::from("ffmpeg")), ..Default::default() };
        // Straight to video, not through a lossy GIF.
        assert_eq!(route(&ffmpeg, "png", "mp4"), [("png", "mp4")]);
        let via = route(&ffmpeg, "tga", "mp4");
        assert_eq!(via.len(), 2);
        assert_ne!(via[0].1, "gif");
    }

    #[test]
    fn converts_data_and_images_with_builtin_handlers() {
        let dir = tempfile::tempdir().unwrap();
        let csv = dir.path().join("t.csv");
        std::fs::write(&csv, "name,n\na,1\nb,2\n").unwrap();
        let converter = Converter { programs: Mutex::new(Some(Programs::default())) };
        let out = converter.convert(&csv, &dir.path().join("t.yaml"), false).unwrap();
        assert_eq!(out.steps.len(), 2);
        let yaml = std::fs::read_to_string(dir.path().join("t.yaml")).unwrap();
        assert!(yaml.contains("name: a"));

        let png = dir.path().join("p.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([255, 0, 0, 128])).save(&png).unwrap();
        converter.convert(&png, &dir.path().join("p.jpg"), false).unwrap();
        assert!(dir.path().join("p.jpg").exists());
        assert!(converter.convert(&png, &dir.path().join("p.mp3"), false).is_err());
    }
}

