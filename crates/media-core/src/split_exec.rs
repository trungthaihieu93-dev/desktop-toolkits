//! Executing a split plan without re-encoding and without ever damaging a user's files.
//!
//! 1. **Cutting:** one FFmpeg pass with the `segment` muxer copies the source's frames into one
//!    temporary file per segment. Cut times are placed half a frame before each boundary, with
//!    `-copyts`, so every segment starts on exactly its planned frame. The cuts go into FFmpeg's NUT
//!    container, which, unlike MP3, can be read back at any length, including a single frame.
//! 2. **Finishing:** each cut is muxed to MP3 with the source's tags and cover art, a title and a
//!    track number, then moved to its final name.
//!
//! All intermediate files are temporary files in the output folder, removed whatever happens.
//! Without permission for that path, an existing file is never replaced, even one that appeared
//! after planning.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, ProgressClock, StdinMode, run_lines};
use crate::output::{TempFiles, check_writable, move_into_place, sweep_stale_temps};
use crate::split_plan::{PlannedSegment, SplitPlan};

/// Share of the overall progress taken by the cutting pass; finishing takes the rest.
const CUTTING_SHARE: f64 = 0.95;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SplitStage {
    /// Copying the source's frames into one temporary file per segment.
    Cutting,
    /// Adding tags and cover art, and moving each file to its final name.
    Finishing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitProgress {
    pub stage: SplitStage,
    /// 1-based number of the segment being worked on.
    pub segment_index: usize,
    pub segment_count: usize,
    pub file_name: String,
    /// 0.0 to 1.0 within the current segment and stage.
    pub segment_fraction: f64,
    /// 0.0 to 1.0 over the whole split; never decreases.
    pub overall_fraction: f64,
}

#[derive(Debug)]
pub enum SplitStatus {
    Completed,
    Cancelled,
    Failed(MediaError),
}

/// What happened, always with the files that were written before the run ended.
#[derive(Debug)]
pub struct SplitOutcome {
    pub written: Vec<PathBuf>,
    pub status: SplitStatus,
}

/// Runs `plan`. Existing files are replaced only if their paths are in `allowed_overwrites`.
pub async fn execute_split(
    ff: &Ffmpeg,
    plan: &SplitPlan,
    allowed_overwrites: &[PathBuf],
    cancel: &CancellationToken,
    mut on_progress: impl FnMut(&SplitProgress),
) -> SplitOutcome {
    let mut written = Vec::with_capacity(plan.segments.len());
    let status = match run(
        ff,
        plan,
        allowed_overwrites,
        cancel,
        &mut on_progress,
        &mut written,
    )
    .await
    {
        Ok(()) => SplitStatus::Completed,
        Err(MediaError::Cancelled) => SplitStatus::Cancelled,
        Err(e) => SplitStatus::Failed(e),
    };
    SplitOutcome { written, status }
}

async fn run(
    ff: &Ffmpeg,
    plan: &SplitPlan,
    allowed_overwrites: &[PathBuf],
    cancel: &CancellationToken,
    on_progress: &mut impl FnMut(&SplitProgress),
    written: &mut Vec<PathBuf>,
) -> Result<()> {
    if !plan.input.is_file() {
        return Err(MediaError::FileNotFound(plan.input.clone()));
    }
    if plan.segments.len() < 2 {
        return Err(MediaError::InvalidMarkers("add at least one marker".into()));
    }
    check_writable(&plan.output_dir)?;
    sweep_stale_temps(&plan.output_dir);
    let temps = TempFiles::new(&plan.output_dir);
    let result = async {
        cut(ff, plan, cancel, &temps, on_progress).await?;
        finish(
            ff,
            plan,
            allowed_overwrites,
            cancel,
            &temps,
            on_progress,
            written,
        )
        .await
    }
    .await;
    temps.remove().await;
    result
}

/// Cutting: one pass of the `segment` muxer writes every segment's frames to its temporary file.
async fn cut(
    ff: &Ffmpeg,
    plan: &SplitPlan,
    cancel: &CancellationToken,
    temps: &TempFiles,
    on_progress: &mut impl FnMut(&SplitProgress),
) -> Result<()> {
    let half = 0.5 * plan.frame_duration_secs;
    let cut_times = plan.segments[1..]
        .iter()
        .map(|s| format!("{:.6}", s.start_secs - half))
        .collect::<Vec<_>>()
        .join(",");
    let mut args: Vec<OsString> = strings(&[
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "error",
        "-progress",
        "pipe:1",
        "-copyts",
        "-f",
        "mp3",
        "-i",
    ]);
    args.push(plan.input.clone().into());
    args.extend(strings(&[
        "-map",
        "0:a:0",
        "-c",
        "copy",
        "-map_metadata",
        "-1",
        "-f",
        "segment",
        "-segment_format",
        "nut",
        "-segment_times",
        &cut_times,
        "-reset_timestamps",
        "0",
        "-segment_start_number",
        "1",
    ]));
    args.push(temps.pattern("cut"));

    let total = plan.frame_count as f64 * plan.frame_duration_secs;
    let report = |t: f64, on_progress: &mut dyn FnMut(&SplitProgress)| {
        let segment = segment_at(&plan.segments, t);
        let length = segment.end_secs - segment.start_secs;
        on_progress(&SplitProgress {
            stage: SplitStage::Cutting,
            segment_index: segment.index,
            segment_count: plan.segments.len(),
            file_name: segment.file_name.clone(),
            segment_fraction: ((t - segment.start_secs) / length).clamp(0.0, 1.0),
            overall_fraction: (CUTTING_SHARE * t / total).clamp(0.0, CUTTING_SHARE),
        });
    };
    report(0.0, on_progress);
    let mut clock = ProgressClock::default();
    let out = run_lines(ff, &args, cancel, StdinMode::Piped, |line| {
        if let Some(t) = clock.feed(line) {
            report(t, on_progress);
        }
    })
    .await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    if let Some(missing) = (1..=plan.segments.len())
        .map(|k| temps.path("cut", k))
        .find(|p| !p.is_file())
    {
        return Err(MediaError::UnexpectedOutput(format!(
            "the media engine did not write {}",
            missing.display()
        )));
    }
    Ok(())
}

/// The segment containing time `t` on the source's timeline.
fn segment_at(segments: &[PlannedSegment], t: f64) -> &PlannedSegment {
    segments
        .iter()
        .rev()
        .find(|s| t >= s.start_secs)
        .unwrap_or(&segments[0])
}

/// Finishing: tag each cut and move it into place, in order.
async fn finish(
    ff: &Ffmpeg,
    plan: &SplitPlan,
    allowed_overwrites: &[PathBuf],
    cancel: &CancellationToken,
    temps: &TempFiles,
    on_progress: &mut impl FnMut(&SplitProgress),
    written: &mut Vec<PathBuf>,
) -> Result<()> {
    let count = plan.segments.len();
    for segment in &plan.segments {
        if cancel.is_cancelled() {
            return Err(MediaError::Cancelled);
        }
        let report = |fraction: f64, on_progress: &mut dyn FnMut(&SplitProgress)| {
            let done = (segment.index - 1) as f64 + fraction;
            on_progress(&SplitProgress {
                stage: SplitStage::Finishing,
                segment_index: segment.index,
                segment_count: count,
                file_name: segment.file_name.clone(),
                segment_fraction: fraction,
                overall_fraction: CUTTING_SHARE + (1.0 - CUTTING_SHARE) * done / count as f64,
            });
        };
        report(0.0, on_progress);
        let tagged = temps.path("tagged", segment.index);
        tag(
            ff,
            plan,
            segment,
            &temps.path("cut", segment.index),
            &tagged,
            cancel,
        )
        .await?;
        let allow = allowed_overwrites.iter().any(|p| p == &segment.path);
        move_into_place(&tagged, &segment.path, allow, &plan.input)?;
        written.push(segment.path.clone());
        report(1.0, on_progress);
    }
    Ok(())
}

/// Muxes one cut to MP3 with the source's tags and cover art, a title and a track number. Only the
/// start of the source is read: its cover art arrives when the file is opened.
async fn tag(
    ff: &Ffmpeg,
    plan: &SplitPlan,
    segment: &PlannedSegment,
    cut: &Path,
    dest: &Path,
    cancel: &CancellationToken,
) -> Result<()> {
    let mut args: Vec<OsString> = strings(&[
        "-hide_banner",
        "-nostats",
        "-nostdin",
        "-loglevel",
        "error",
        "-n",
        "-f",
        "mp3",
        "-t",
        "1",
        "-i",
    ]);
    args.push(plan.input.clone().into());
    args.extend(strings(&["-f", "nut", "-i"]));
    args.push(cut.into());
    args.extend(strings(&[
        "-map",
        "1:a:0",
        "-map",
        "0:v?",
        "-c",
        "copy",
        "-map_metadata",
        "0",
        "-id3v2_version",
        "3",
        "-metadata",
        &format!("title={}", segment.title),
        "-metadata",
        &format!("track={}/{}", segment.index, plan.segments.len()),
        "-f",
        "mp3",
    ]));
    args.push(dest.into());
    let out = run_lines(ff, &args, cancel, StdinMode::Null, |_| {}).await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    Ok(())
}

fn strings(parts: &[&str]) -> Vec<OsString> {
    parts.iter().map(OsString::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segment(index: usize, start: f64, end: f64) -> PlannedSegment {
        PlannedSegment {
            index,
            start_frame: 0,
            end_frame: 0,
            start_secs: start,
            end_secs: end,
            file_name: format!("{index}.mp3"),
            path: PathBuf::from(format!("{index}.mp3")),
            title: index.to_string(),
        }
    }

    #[test]
    fn finds_the_segment_at_a_time() {
        let segments = [
            segment(1, 0.0, 10.0),
            segment(2, 10.0, 25.0),
            segment(3, 25.0, 30.0),
        ];
        assert_eq!(segment_at(&segments, 0.0).index, 1);
        assert_eq!(segment_at(&segments, 9.99).index, 1);
        assert_eq!(segment_at(&segments, 10.0).index, 2);
        assert_eq!(segment_at(&segments, 29.0).index, 3);
        assert_eq!(segment_at(&segments, -1.0).index, 1);
    }
}
