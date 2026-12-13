//! Turning markers into a validated split plan: markers snap to MP3 frame boundaries, segments get
//! safe and unique names, and the plan refuses to overwrite the source file.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{MediaError, Result};
use crate::naming::{NameContext, Template, collision_key, unique_file_names};
use crate::probe::AudioInfo;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedSegment {
    /// 1-based segment number.
    pub index: usize,
    /// First frame of the segment.
    pub start_frame: u64,
    /// Frame after the last frame of the segment.
    pub end_frame: u64,
    pub start_secs: f64,
    pub end_secs: f64,
    pub file_name: String,
    pub path: PathBuf,
    /// Title tag written to the segment: the file name without its extension.
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitPlan {
    pub input: PathBuf,
    pub output_dir: PathBuf,
    pub frame_count: u64,
    pub frame_duration_secs: f64,
    pub segments: Vec<PlannedSegment>,
    /// Outputs whose names already exist and would be replaced.
    pub conflicts: Vec<PathBuf>,
}

/// Snaps a time to the nearest MP3 frame boundary.
pub fn snap_to_frame(secs: f64, frame_duration_secs: f64) -> u64 {
    (secs.max(0.0) / frame_duration_secs).round() as u64
}

/// Builds the plan for splitting `info.path` at `markers_secs` into `output_dir`.
pub fn build_plan(
    info: &AudioInfo,
    markers_secs: &[f64],
    template: &str,
    output_dir: &Path,
) -> Result<SplitPlan> {
    let template = Template::parse(template)?;
    if !output_dir.is_dir() {
        return Err(MediaError::OutputFolderNotWritable(
            output_dir.to_path_buf(),
        ));
    }
    let frame_duration = info.frame_duration_secs();
    let boundaries = snapped_boundaries(markers_secs, info.frame_count, frame_duration)?;
    let count = boundaries.len() - 1;

    let source_stem = info
        .path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stems: Vec<String> = boundaries
        .windows(2)
        .enumerate()
        .map(|(i, w)| {
            template.render(&NameContext {
                name: &source_stem,
                title: info.tags.title.as_deref(),
                artist: info.tags.artist.as_deref(),
                album: info.tags.album.as_deref(),
                index: i + 1,
                count,
                start_secs: w[0] as f64 * frame_duration,
            })
        })
        .collect();
    let names = unique_file_names(&stems);

    let mut segments = Vec::with_capacity(count);
    let mut conflicts = Vec::new();
    for (i, (w, file_name)) in boundaries.windows(2).zip(names).enumerate() {
        let path = output_dir.join(&file_name);
        if would_overwrite_source(&path, &file_name, &info.path, output_dir) {
            return Err(MediaError::WouldOverwriteSource(path));
        }
        if path.symlink_metadata().is_ok() {
            conflicts.push(path.clone());
        }
        segments.push(PlannedSegment {
            index: i + 1,
            start_frame: w[0],
            end_frame: w[1],
            start_secs: w[0] as f64 * frame_duration,
            end_secs: w[1] as f64 * frame_duration,
            title: file_name.trim_end_matches(".mp3").to_owned(),
            file_name,
            path,
        });
    }
    Ok(SplitPlan {
        input: info.path.clone(),
        output_dir: output_dir.to_path_buf(),
        frame_count: info.frame_count,
        frame_duration_secs: frame_duration,
        segments,
        conflicts,
    })
}

/// Frame boundaries of all segments: `0`, the snapped markers in order, and `frame_count`.
fn snapped_boundaries(
    markers_secs: &[f64],
    frame_count: u64,
    frame_duration: f64,
) -> Result<Vec<u64>> {
    if markers_secs.is_empty() {
        return Err(MediaError::InvalidMarkers("add at least one marker".into()));
    }
    let mut frames = Vec::with_capacity(markers_secs.len() + 2);
    for &t in markers_secs {
        if !t.is_finite() {
            return Err(MediaError::InvalidMarkers(
                "a marker has no valid time".into(),
            ));
        }
        let frame = snap_to_frame(t, frame_duration);
        if frame == 0 || frame >= frame_count {
            return Err(MediaError::InvalidMarkers(format!(
                "the marker at {} is at or beyond the start or end of the file",
                display_clock(t)
            )));
        }
        frames.push(frame);
    }
    frames.sort_unstable();
    if let Some(w) = frames.windows(2).find(|w| w[0] == w[1]) {
        return Err(MediaError::InvalidMarkers(format!(
            "two markers fall on the same frame at {}",
            display_clock(w[0] as f64 * frame_duration)
        )));
    }
    frames.insert(0, 0);
    frames.push(frame_count);
    Ok(frames)
}

/// True if `candidate` is the source file: the same name (ignoring case) in the source's folder,
/// or an existing path that resolves to the source.
fn would_overwrite_source(
    candidate: &Path,
    file_name: &str,
    source: &Path,
    output_dir: &Path,
) -> bool {
    let source_dir = match source.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    if let (Ok(out), Ok(src_dir), Some(src_name)) = (
        output_dir.canonicalize(),
        source_dir.canonicalize(),
        source.file_name(),
    ) && out == src_dir
        && collision_key(&src_name.to_string_lossy()) == collision_key(file_name)
    {
        return true;
    }
    matches!(
        (candidate.canonicalize(), source.canonicalize()),
        (Ok(a), Ok(b)) if a == b
    )
}

/// `H:MM:SS.cc` or `M:SS.cc`, for messages.
pub(crate) fn display_clock(secs: f64) -> String {
    let centis = (secs.max(0.0) * 100.0).round() as u64;
    let (h, m, s, c) = (
        centis / 360_000,
        (centis / 6_000) % 60,
        (centis / 100) % 60,
        centis % 100,
    );
    if h > 0 {
        format!("{h}:{m:02}:{s:02}.{c:02}")
    } else {
        format!("{m}:{s:02}.{c:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::probe::{MpegVersion, Tags};

    const FRAME: f64 = 1152.0 / 44_100.0;

    fn info(dir: &Path, frames: u64) -> AudioInfo {
        AudioInfo {
            path: dir.join("concert.mp3"),
            duration_secs: frames as f64 * FRAME,
            frame_count: frames,
            sample_rate: 44_100,
            samples_per_frame: 1152,
            mpeg_version: MpegVersion::Mpeg1,
            channel_layout: "stereo".into(),
            bitrate_kbps: Some(128),
            tags: Tags {
                title: Some("Harbour".into()),
                artist: None,
                album: None,
            },
            has_cover_art: false,
        }
    }

    #[test]
    fn snaps_to_the_nearest_frame() {
        assert_eq!(snap_to_frame(0.0, FRAME), 0);
        assert_eq!(snap_to_frame(FRAME * 10.4, FRAME), 10);
        assert_eq!(snap_to_frame(FRAME * 10.6, FRAME), 11);
        assert_eq!(snap_to_frame(-1.0, FRAME), 0);
    }

    #[test]
    fn builds_segments_from_unsorted_markers() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        let plan = build_plan(
            &info,
            &[FRAME * 600.2, FRAME * 300.0],
            "{name} {index:02}",
            dir.path(),
        )
        .unwrap();
        let ranges: Vec<_> = plan
            .segments
            .iter()
            .map(|s| (s.start_frame, s.end_frame))
            .collect();
        assert_eq!(ranges, vec![(0, 300), (300, 600), (600, 1_000)]);
        assert_eq!(plan.segments[1].file_name, "concert 02.mp3");
        assert_eq!(plan.segments[1].title, "concert 02");
        assert_eq!(plan.segments[1].start_secs, 300.0 * FRAME);
        assert!(plan.conflicts.is_empty());
    }

    #[test]
    fn rejects_markers_at_the_edges_and_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        for markers in [
            vec![],
            vec![0.0],
            vec![FRAME * 0.4],
            vec![FRAME * 1_000.0],
            vec![FRAME * 5.0, FRAME * 5.2],
            vec![f64::NAN],
        ] {
            assert!(
                matches!(
                    build_plan(&info, &markers, "{index}", dir.path()),
                    Err(MediaError::InvalidMarkers(_))
                ),
                "{markers:?}"
            );
        }
        assert!(build_plan(&info, &[FRAME, FRAME * 999.0], "{index}", dir.path()).is_ok());
    }

    #[test]
    fn refuses_to_overwrite_the_source_ignoring_case() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        std::fs::write(&info.path, b"source").unwrap();
        for template in ["concert", "CONCERT", "{name}"] {
            assert!(
                matches!(
                    build_plan(&info, &[FRAME * 500.0], template, dir.path()),
                    Err(MediaError::WouldOverwriteSource(_))
                ),
                "{template}"
            );
        }
        let other = tempfile::tempdir().unwrap();
        assert!(build_plan(&info, &[FRAME * 500.0], "{name}", other.path()).is_ok());
    }

    #[test]
    fn lists_existing_outputs_as_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        std::fs::write(dir.path().join("part 2.mp3"), b"existing").unwrap();
        let plan = build_plan(&info, &[FRAME * 500.0], "part {index}", dir.path()).unwrap();
        assert_eq!(plan.conflicts, vec![dir.path().join("part 2.mp3")]);
    }

    #[test]
    fn tag_values_cannot_leave_the_output_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut info = info(dir.path(), 1_000);
        info.tags.title = Some("../../evil".into());
        let plan = build_plan(&info, &[FRAME * 500.0], "{title} {index}", dir.path()).unwrap();
        for s in &plan.segments {
            assert_eq!(s.path.parent(), Some(dir.path()));
            assert!(!s.file_name.contains(['/', '\\']));
        }
    }

    #[test]
    fn requires_an_existing_output_folder() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        let missing = dir.path().join("missing");
        assert!(matches!(
            build_plan(&info, &[FRAME * 500.0], "{index}", &missing),
            Err(MediaError::OutputFolderNotWritable(_))
        ));
    }

    #[test]
    fn rejects_an_invalid_template() {
        let dir = tempfile::tempdir().unwrap();
        let info = info(dir.path(), 1_000);
        assert!(matches!(
            build_plan(&info, &[FRAME * 500.0], "{genre}", dir.path()),
            Err(MediaError::InvalidTemplate(_))
        ));
    }

    #[test]
    fn formats_clock_for_messages() {
        assert_eq!(display_clock(65.026), "1:05.03");
        assert_eq!(display_clock(3_725.4), "1:02:05.40");
    }
}
