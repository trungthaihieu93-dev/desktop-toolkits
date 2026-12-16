//! Still frames for the preview when the webview cannot play a video, and for the timeline's
//! thumbnails: one frame, scaled and encoded as JPEG, from the bundled FFmpeg.

use std::path::Path;

use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::{Ffmpeg, run_bytes};
use crate::frames::FrameTable;

pub const MIN_WIDTH: u32 = 16;
pub const MAX_WIDTH: u32 = 1920;
/// Larger than any JPEG of a 1920-pixel-wide frame; more output means something is wrong.
const MAX_JPEG_BYTES: usize = 8 * 1024 * 1024;

/// Which frame a still shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StillKind {
    /// The keyframe at or before the time: fast, for scrubbing and thumbnails.
    Keyframe,
    /// The frame shown at the time: decodes from the keyframe before it.
    Exact,
}

/// A JPEG of the frame of `path`'s video stream `stream` at `time_secs`, `width` pixels wide.
#[allow(clippy::too_many_arguments)]
pub async fn frame_jpeg(
    ff: &Ffmpeg,
    path: &Path,
    demuxer: &str,
    stream: usize,
    table: &FrameTable,
    time_secs: f64,
    width: u32,
    kind: StillKind,
    cancel: &CancellationToken,
) -> Result<Vec<u8>> {
    if !(MIN_WIDTH..=MAX_WIDTH).contains(&width) {
        return Err(MediaError::InvalidSettings(format!(
            "a preview is {MIN_WIDTH} to {MAX_WIDTH} pixels wide"
        )));
    }
    if !time_secs.is_finite() || time_secs < 0.0 || time_secs > table.end_secs() + 1.0 {
        return Err(MediaError::InvalidSettings(
            "the preview time is outside the video".into(),
        ));
    }
    let frame = table.frame_at(time_secs);
    let (seek, accurate) = match kind {
        StillKind::Keyframe => (table.time_secs(table.keyframe_at_or_before(frame)), false),
        StillKind::Exact => (table.time_secs(frame), true),
    };
    // Only the video is mapped here, which can move the zero point (see `frames`).
    let seek = (seek - table.video_only_offset_secs()).max(0.0);
    let mut args: Vec<std::ffi::OsString> = ["-hide_banner", "-nostdin", "-loglevel", "error"]
        .map(Into::into)
        .to_vec();
    args.extend(["-f".into(), demuxer.into()]);
    if !accurate {
        args.push("-noaccurate_seek".into());
    }
    args.extend(["-ss".into(), format!("{seek:.6}").into(), "-i".into()]);
    args.push(path.as_os_str().to_owned());
    args.extend(
        [
            "-map".to_owned(),
            format!("0:{stream}"),
            "-frames:v".to_owned(),
            "1".to_owned(),
            "-vf".to_owned(),
            format!("scale={width}:-2"),
            "-c:v".to_owned(),
            "mjpeg".to_owned(),
            "-q:v".to_owned(),
            "5".to_owned(),
            "-f".to_owned(),
            "image2pipe".to_owned(),
            "-".to_owned(),
        ]
        .map(Into::into),
    );

    let mut jpeg = Vec::new();
    let mut too_large = false;
    let out = run_bytes(ff, &args, cancel, |chunk| {
        if jpeg.len() + chunk.len() > MAX_JPEG_BYTES {
            too_large = true;
        } else {
            jpeg.extend_from_slice(chunk);
        }
    })
    .await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    if too_large || jpeg.is_empty() || !jpeg.starts_with(&[0xFF, 0xD8]) {
        return Err(MediaError::UnexpectedOutput(
            "the media engine returned no picture for this time".into(),
        ));
    }
    Ok(jpeg)
}
