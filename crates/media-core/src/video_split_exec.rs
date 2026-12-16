//! Executing a video split plan: one FFmpeg call per part, into a temporary file in the output
//! folder, then moved to its final name without ever damaging a user's file.
//!
//! - **Lossless:** `-ss` before the input on the part's keyframe, streams copied, timestamps moved
//!   to start at zero (`-avoid_negative_ts make_zero`). Never `-copyts`: parts would start at the
//!   source's times behind edit lists, which some players ignore.
//! - **Precise:** the input is opened at the keyframe before the part, and an output `-ss` skips
//!   the frames before the part's first frame while re-encoding.
//!
//! Seek times get half a millisecond added: a time printed with six decimals can round to just
//! before the keyframe it names, and FFmpeg would then seek to the keyframe before that one.

use std::ffi::OsString;
use std::path::PathBuf;

use tokio_util::sync::CancellationToken;

use crate::encoders::VideoCodec;
use crate::encoding::Quality;
use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, ProgressClock, StdinMode, run_lines};
use crate::frames::cut_maps;
use crate::media_info::Container;
use crate::output::{TempFiles, check_writable, move_into_place, sweep_stale_temps};
use crate::split_exec::{SplitOutcome, SplitProgress, SplitStage, SplitStatus};
use crate::video_split_plan::{VideoSegment, VideoSplitPlan};

const SEEK_SLACK_SECS: f64 = 0.0005;
/// Matroska seeks with B-frames land one keyframe early unless the target is well past the
/// keyframe (LosslessCut #1216; reproduced here, needing more than 0.08 s at 25 fps with two
/// B-frames). Lossless cuts aim half-way to the next keyframe, which still finds this one.
const MATROSKA_SEEK_LIMIT_SECS: f64 = 1.0;

/// Runs `plan`. Existing files are replaced only if their paths are in `allowed_overwrites`.
pub async fn execute_video_split(
    ff: &Ffmpeg,
    plan: &VideoSplitPlan,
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
    plan: &VideoSplitPlan,
    allowed_overwrites: &[PathBuf],
    cancel: &CancellationToken,
    on_progress: &mut impl FnMut(&SplitProgress),
    written: &mut Vec<PathBuf>,
) -> Result<()> {
    if let Some(reason) = &plan.needs_choice {
        return Err(MediaError::InvalidSettings(reason.clone()));
    }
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
        let total: f64 = plan
            .segments
            .iter()
            .map(|s| s.end_secs - s.start_secs)
            .sum();
        let mut done = 0.0;
        for segment in &plan.segments {
            if cancel.is_cancelled() {
                return Err(MediaError::Cancelled);
            }
            let temp = temps.path("part", segment.index);
            write_part(ff, plan, segment, &temp, cancel, |t| {
                let length = (segment.end_secs - segment.start_secs).max(f64::EPSILON);
                on_progress(&SplitProgress {
                    stage: SplitStage::Cutting,
                    segment_index: segment.index,
                    segment_count: plan.segments.len(),
                    file_name: segment.file_name.clone(),
                    segment_fraction: (t / length).clamp(0.0, 1.0),
                    overall_fraction: ((done + t.min(length)) / total.max(f64::EPSILON))
                        .clamp(0.0, 1.0),
                });
            })
            .await?;
            match temp.metadata() {
                Ok(meta) if meta.len() > 0 => {}
                _ => {
                    return Err(MediaError::UnexpectedOutput(format!(
                        "the media engine wrote nothing for {}",
                        segment.file_name
                    )));
                }
            }
            let allow = allowed_overwrites.iter().any(|p| p == &segment.path);
            move_into_place(&temp, &segment.path, allow, &plan.input)?;
            written.push(segment.path.clone());
            done += segment.end_secs - segment.start_secs;
        }
        Ok(())
    }
    .await;
    temps.remove().await;
    result
}

/// Writes one part to `temp`, reporting the time written within the part.
async fn write_part(
    ff: &Ffmpeg,
    plan: &VideoSplitPlan,
    segment: &VideoSegment,
    temp: &std::path::Path,
    cancel: &CancellationToken,
    mut on_time: impl FnMut(f64),
) -> Result<()> {
    let args = part_args(plan, segment, temp);
    let mut clock = ProgressClock::default();
    on_time(0.0);
    let out = run_lines(ff, &args, cancel, StdinMode::Piped, |line| {
        if let Some(t) = clock.feed(line) {
            on_time(t);
        }
    })
    .await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    Ok(())
}

/// The FFmpeg arguments for one part.
fn part_args(
    plan: &VideoSplitPlan,
    segment: &VideoSegment,
    temp: &std::path::Path,
) -> Vec<OsString> {
    let first = segment.index == 1;
    let last = segment.index == plan.segments.len();
    // The first part starts at the beginning of the file, with no seek, so audio that plays before
    // the first video frame is kept; its times then count from zero.
    let duration = if first {
        segment.end_secs
    } else {
        segment.end_secs - segment.start_secs
    };
    // Packets are copied in decoding order, so a time limit alone would also take the next
    // keyframe and the B-frames before it. A frame count is exact: in a closed group of pictures,
    // every frame shown before the next part's keyframe is decoded before it.
    let frames = (segment.end_frame - segment.start_frame).to_string();
    // No `-nostdin`: the run's stdin is piped so that a cancel can ask FFmpeg to finish with `q`.
    let mut args: Vec<String> = [
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "error",
        "-progress",
        "pipe:1",
    ]
    .map(String::from)
    .to_vec();
    if let Some(reencode) = &plan.reencode {
        args.extend(reencode.video.input_args());
    }
    args.extend(["-f".into(), plan.demuxer.clone()]);
    // Where the input is opened. A lossless cut must land on the part's keyframe exactly, so it
    // aims just past it. A precise cut decodes accurately and drops every frame before the input
    // seek, so it aims half a frame before the keyframe, and its output seek keeps the part's
    // first frame (see the output `-ss` below).
    let input_seek = match &plan.reencode {
        None if plan.demuxer == "matroska" => {
            segment.seek_secs + (segment.keyframe_gap_secs / 2.0).min(MATROSKA_SEEK_LIMIT_SECS)
        }
        None => segment.seek_secs + SEEK_SLACK_SECS,
        Some(_) => (segment.seek_secs - segment.half_frame_secs).max(0.0),
    };
    if !first {
        args.extend(["-ss".into(), secs(input_seek)]);
    }
    args.push("-i".into());
    let mut out: Vec<OsString> = args.into_iter().map(OsString::from).collect();
    out.push(plan.input.clone().into());

    let mut rest: Vec<String> = Vec::new();
    match &plan.reencode {
        None => {
            if !last {
                rest.extend(["-t".into(), secs(duration), "-frames:v".into(), frames]);
            }
            rest.extend(cut_maps(Some(plan.video_stream)));
            rest.extend(["-c".into(), "copy".into()]);
            rest.extend(["-avoid_negative_ts".into(), "make_zero".into()]);
        }
        Some(reencode) => {
            // Output times count from the input seek. Skipping to just before the part's first
            // frame keeps that frame, at time zero, and drops the one before it, a whole frame
            // earlier. (Half a frame here would start the part at half a frame, which the encoder
            // rounds up to a whole one, and the time limit would then cut the last frame.)
            let offset = segment.start_secs - input_seek - SEEK_SLACK_SECS;
            if !first && offset > 0.0 {
                rest.extend(["-ss".into(), secs(offset)]);
            }
            if !last {
                rest.extend(["-t".into(), secs(duration), "-frames:v".into(), frames]);
            }
            rest.extend(cut_maps(Some(plan.video_stream)));
            if let Some(filter) = reencode.video.filter_suffix() {
                rest.extend(["-vf".into(), filter.into()]);
            }
            rest.extend(reencode.video.output_args(Quality::High, plan.video_height));
            rest.extend(reencode.audio.output_args(Quality::High));
        }
    }
    rest.extend(["-map_metadata".into(), "0".into()]);
    rest.extend(["-metadata".into(), format!("title={}", segment.title)]);
    if matches!(plan.output_container, Container::Mp4 | Container::Mov) {
        rest.extend(["-movflags".into(), "+faststart".into()]);
        // Apple's players need HEVC tagged hvc1 in MP4 and MOV.
        let hevc = match &plan.reencode {
            Some(r) => r.video.codec() == VideoCodec::Hevc,
            None => plan.source_is_hevc(),
        };
        if hevc {
            rest.extend(["-tag:v".into(), "hvc1".into()]);
        }
    }
    rest.extend(["-f".into(), plan.output_container.muxer().into()]);
    out.extend(rest.into_iter().map(OsString::from));
    out.push(temp.as_os_str().to_owned());
    out
}

fn secs(value: f64) -> String {
    format!("{value:.6}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::encoders::{Framework, OsEncoder};
    use crate::encoding::{AudioCodec, VideoEncoder};
    use crate::video_split_plan::{CutMode, Reencode};

    fn segment(index: usize, start: f64, end: f64, seek: f64) -> VideoSegment {
        VideoSegment {
            index,
            start_frame: 0,
            end_frame: 0,
            start_secs: start,
            end_secs: end,
            seek_secs: seek,
            keyframe_gap_secs: 1.0,
            half_frame_secs: 0.02,
            shift_secs: 0.0,
            file_name: format!("part {index}.mp4"),
            path: PathBuf::from(format!("part {index}.mp4")),
            title: format!("part {index}"),
        }
    }

    fn plan(reencode: Option<Reencode>) -> VideoSplitPlan {
        VideoSplitPlan {
            input: PathBuf::from("in.mp4"),
            demuxer: "mov".into(),
            video_stream: 0,
            video_codec: "h264".into(),
            video_height: 1080,
            has_audio: true,
            mode: if reencode.is_some() {
                CutMode::Precise
            } else {
                CutMode::Lossless
            },
            output_container: Container::Mp4,
            reencode,
            needs_choice: None,
            output_dir: PathBuf::from("."),
            segments: vec![segment(1, 0.0, 2.0, 0.0), segment(2, 2.4, 5.0, 2.0)],
            conflicts: Vec::new(),
        }
    }

    fn joined(args: &[OsString]) -> String {
        args.iter()
            .map(|a| a.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn a_lossless_part_seeks_to_its_keyframe_and_copies() {
        let p = plan(None);
        let args = joined(&part_args(
            &p,
            &p.segments[0],
            std::path::Path::new("t.part"),
        ));
        // The first part reads from the start of the file.
        assert!(args.contains("-f mov -i in.mp4 -t 2.000000 -frames:v 0 -map 0:0 -map 0:a? -c copy -avoid_negative_ts make_zero"), "{args}");
        assert!(
            args.contains("-movflags +faststart") && args.ends_with("-f mp4 t.part"),
            "{args}"
        );
        assert!(!args.contains("-copyts"));
        // FFmpeg reads `q` from stdin when the split is cancelled.
        assert!(!args.contains("-nostdin"), "{args}");
        // The last part runs to the end.
        let args = joined(&part_args(
            &p,
            &p.segments[1],
            std::path::Path::new("t.part"),
        ));
        assert!(!args.contains("-t "), "{args}");
    }

    #[test]
    fn a_precise_part_decodes_from_the_keyframe_before_it() {
        let encoder = OsEncoder {
            codec: VideoCodec::Hevc,
            ffmpeg_name: "hevc_mf".into(),
            framework: Framework::MediaFoundation { hardware: true },
        };
        let p = plan(Some(Reencode {
            video: VideoEncoder::Os { encoder },
            audio: AudioCodec::Aac,
        }));
        let args = joined(&part_args(
            &p,
            &p.segments[1],
            std::path::Path::new("t.part"),
        ));
        assert!(
            // Opened half a frame before the keyframe at 2.0, skipping to just before 2.4.
            args.contains("-ss 1.980000 -i in.mp4 -ss 0.419500"),
            "{args}"
        );
        assert!(args.contains("-c:v hevc_mf -hw_encoding 1"), "{args}");
        assert!(args.contains("-c:a aac"), "{args}");
        assert!(args.contains("-tag:v hvc1"), "{args}");
        assert!(!args.contains("-c copy"));
    }

    #[test]
    fn copied_hevc_in_mp4_is_tagged_for_apple_players() {
        let mut p = plan(None);
        p.video_codec = "hevc".into();
        let args = joined(&part_args(
            &p,
            &p.segments[0],
            std::path::Path::new("t.part"),
        ));
        assert!(args.contains("-tag:v hvc1"), "{args}");
    }
}
