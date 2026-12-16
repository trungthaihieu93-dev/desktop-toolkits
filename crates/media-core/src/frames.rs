//! The frame table of a video: every frame's time and which frames are keyframes, read in one
//! stream-copy pass without decoding.
//!
//! Times are FFmpeg's own: the input's start time is already removed, so a frame's time is exactly
//! the value to pass to `-ss` to seek to it. Nothing here subtracts the first frame's time again;
//! research measured that doing so moves cuts early on files whose audio starts first.
//!
//! FFmpeg's zero point depends on which streams a command maps: for a transport stream whose audio
//! starts half a second before its video, the video's first frame is at 0.5 s when the audio is
//! mapped too, and at 0 when it is not. Every command that uses these times therefore maps the
//! same streams as a cut: the video and every audio stream ([`cut_maps`]). Commands that cannot,
//! such as decoding one audio stream or one still frame, measure how far their zero point is from
//! the cut's and shift by that.

use std::path::Path;

use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::parse::{FramecrcLine, framecrc_line, parse_ratio};
use crate::ffmpeg::{Ffmpeg, StdinMode, run_lines};

/// More frames than any real file has (about 46 hours at 30 fps). A file claiming more is refused
/// rather than filling memory.
pub const MAX_FRAMES: usize = 5_000_000;

#[derive(Debug, Clone, PartialEq)]
pub struct FrameTable {
    /// Time base of the timestamps: `num / den` seconds per tick.
    timebase: (u64, u64),
    /// Presentation timestamps of every shown frame, in display order.
    pts: Vec<i64>,
    /// Indices into `pts` of the keyframes, ascending.
    keyframes: Vec<usize>,
    /// Duration of the last frame, in ticks.
    last_duration: i64,
    /// How far a frame's time with only the video mapped is from its time in a cut. Still frames
    /// map only the video and seek to `time - video_only_offset`.
    video_only_offset_secs: f64,
}

impl FrameTable {
    /// Builds the table from `framecrc` output of one video stream.
    pub fn from_framecrc<'a>(lines: impl IntoIterator<Item = &'a str>) -> Result<Self> {
        let mut builder = Builder::default();
        for line in lines {
            builder.feed(line)?;
        }
        builder.finish()
    }

    pub fn len(&self) -> usize {
        self.pts.len()
    }

    pub fn is_empty(&self) -> bool {
        self.pts.is_empty()
    }

    /// Time of frame `index` in seconds, in `-ss` coordinates.
    pub fn time_secs(&self, index: usize) -> f64 {
        let pts = self.pts[index.min(self.pts.len() - 1)];
        self.ticks_to_secs(pts)
    }

    /// Every frame's time in seconds.
    pub fn times_secs(&self) -> Vec<f64> {
        self.pts.iter().map(|&p| self.ticks_to_secs(p)).collect()
    }

    /// The keyframes' indices, ascending.
    pub fn keyframes(&self) -> &[usize] {
        &self.keyframes
    }

    /// Time of the first frame: zero unless the video starts after another stream.
    pub fn video_start_secs(&self) -> f64 {
        self.time_secs(0)
    }

    /// End of the last frame.
    pub fn end_secs(&self) -> f64 {
        self.ticks_to_secs(self.pts[self.pts.len() - 1] + self.last_duration)
    }

    /// The frame shown at `secs`: the last frame starting at or before it, clamped to the video.
    pub fn frame_at(&self, secs: f64) -> usize {
        let ticks = self.secs_to_ticks(secs);
        self.pts.partition_point(|&p| p <= ticks).saturating_sub(1)
    }

    /// The keyframe at or before frame `index`; frame 0 is treated as a keyframe, since a cut can
    /// always start at the beginning.
    pub fn keyframe_at_or_before(&self, index: usize) -> usize {
        let i = self.keyframes.partition_point(|&k| k <= index);
        if i == 0 { 0 } else { self.keyframes[i - 1] }
    }

    /// The first keyframe after frame `index`, if any.
    pub fn next_keyframe(&self, index: usize) -> Option<usize> {
        let i = self.keyframes.partition_point(|&k| k <= index);
        self.keyframes.get(i).copied()
    }

    /// See [`FrameTable::video_only_offset_secs`] on the field.
    pub fn video_only_offset_secs(&self) -> f64 {
        self.video_only_offset_secs
    }

    fn ticks_to_secs(&self, ticks: i64) -> f64 {
        let (num, den) = self.timebase;
        ticks as f64 * num as f64 / den as f64
    }

    fn secs_to_ticks(&self, secs: f64) -> i64 {
        let (num, den) = self.timebase;
        // A thousandth of a tick of slack, so a time computed from a frame finds that frame.
        (secs * den as f64 / num as f64 + 1e-3).floor() as i64
    }
}

#[derive(Default)]
struct Builder {
    timebase: Option<(u64, u64)>,
    frames: Vec<(i64, bool)>,
    last_duration: i64,
}

impl Builder {
    fn feed(&mut self, line: &str) -> Result<()> {
        match framecrc_line(line) {
            FramecrcLine::Header {
                key: "tb",
                stream: Some(0),
                value,
            } => self.timebase = parse_ratio(value),
            FramecrcLine::Packet(packet) if packet.stream == 0 && !packet.is_discarded() => {
                if self.frames.len() >= MAX_FRAMES {
                    return Err(MediaError::UnexpectedOutput(format!(
                        "the video has more than {MAX_FRAMES} frames"
                    )));
                }
                self.frames.push((packet.pts, packet.is_key()));
                self.last_duration = packet.duration.max(0);
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(mut self) -> Result<FrameTable> {
        let timebase = self
            .timebase
            .ok_or_else(|| MediaError::UnexpectedOutput("no time base for the video".into()))?;
        if self.frames.is_empty() {
            return Err(MediaError::UnexpectedOutput(
                "the video has no frames".into(),
            ));
        }
        // Packets arrive in decoding order; B-frames make that differ from display order.
        self.frames.sort_by_key(|&(pts, _)| pts);
        self.frames.dedup_by_key(|&mut (pts, _)| pts);
        let keyframes = self
            .frames
            .iter()
            .enumerate()
            .filter_map(|(i, &(_, key))| key.then_some(i))
            .collect();
        Ok(FrameTable {
            timebase,
            pts: self.frames.into_iter().map(|(pts, _)| pts).collect(),
            keyframes,
            last_duration: self.last_duration,
            video_only_offset_secs: 0.0,
        })
    }
}

/// Reads the frame table of video stream `stream` of `path`, by its index in the file, since a
/// file's first video stream may be cover art. `demuxer` is the format the probe detected, forced
/// so the file is read the same way every time. `on_progress` gets the time reached, in seconds.
pub async fn frame_table(
    ff: &Ffmpeg,
    path: &Path,
    demuxer: Option<&str>,
    stream: usize,
    cancel: &CancellationToken,
    mut on_progress: impl FnMut(f64),
) -> Result<FrameTable> {
    if !path.is_file() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }
    let mut args: Vec<std::ffi::OsString> = ["-hide_banner", "-nostdin", "-nostats"]
        .map(Into::into)
        .to_vec();
    if let Some(demuxer) = demuxer {
        args.extend(["-f".into(), demuxer.into()]);
    }
    args.extend(["-i".into(), path.as_os_str().to_owned()]);
    args.extend(cut_maps(Some(stream)).into_iter().map(Into::into));
    args.extend(["-c", "copy", "-f", "framecrc", "-"].map(Into::into));

    let mut builder = Builder::default();
    let mut failure = None;
    let mut reported = 0usize;
    let out = run_lines(ff, &args, cancel, StdinMode::Null, |line| {
        if failure.is_some() {
            return;
        }
        if let Err(e) = builder.feed(line) {
            failure = Some(e);
            return;
        }
        // Report about every 2,000 frames, so progress is cheap.
        if builder.frames.len() >= reported + 2_000
            && let (Some((num, den)), Some(&(pts, _))) = (builder.timebase, builder.frames.last())
        {
            reported = builder.frames.len();
            on_progress(pts as f64 * num as f64 / den as f64);
        }
    })
    .await?;
    if let Some(e) = failure {
        return Err(e);
    }
    if !out.status.success() {
        return Err(out.failure());
    }
    let mut table = builder.finish()?;
    // The same video with nothing else mapped, for still frames.
    let alone = first_pts_secs(ff, path, demuxer, &[format!("0:{stream}")], 0, cancel).await?;
    table.video_only_offset_secs = table.video_start_secs() - alone.unwrap_or(0.0);
    Ok(table)
}

/// The streams every cut maps: the video, if any, then every audio stream.
pub(crate) fn cut_maps(video: Option<usize>) -> Vec<String> {
    let mut maps = Vec::new();
    if let Some(video) = video {
        maps.extend(["-map".to_owned(), format!("0:{video}")]);
    }
    maps.extend(["-map".to_owned(), "0:a?".to_owned()]);
    maps
}

/// The earliest shown time among the first packets of output stream `output` when `maps` (each a
/// stream specifier such as `0:1` or `0:a?`) are mapped, or `None` without packets.
pub(crate) async fn first_pts_secs(
    ff: &Ffmpeg,
    path: &Path,
    demuxer: Option<&str>,
    maps: &[String],
    output: usize,
    cancel: &CancellationToken,
) -> Result<Option<f64>> {
    let mut args: Vec<std::ffi::OsString> = ["-hide_banner", "-nostdin", "-nostats"]
        .map(Into::into)
        .to_vec();
    if let Some(demuxer) = demuxer {
        args.extend(["-f".into(), demuxer.into()]);
    }
    args.extend(["-i".into(), path.as_os_str().to_owned()]);
    for map in maps {
        args.extend(["-map".into(), map.into()]);
    }
    // A second is enough to see the first shown packets, B-frames included.
    args.extend(["-c", "copy", "-t", "1", "-f", "framecrc", "-"].map(Into::into));
    let mut timebase = None;
    let mut earliest: Option<i64> = None;
    let out = run_lines(
        ff,
        &args,
        cancel,
        StdinMode::Null,
        |line| match framecrc_line(line) {
            FramecrcLine::Header {
                key: "tb",
                stream: Some(s),
                value,
            } if s == output => timebase = parse_ratio(value),
            FramecrcLine::Packet(p) if p.stream == output && !p.is_discarded() => {
                earliest = Some(earliest.map_or(p.pts, |e| e.min(p.pts)));
            }
            _ => {}
        },
    )
    .await?;
    if !out.status.success() {
        return Err(out.failure());
    }
    Ok(match (timebase, earliest) {
        (Some((num, den)), Some(pts)) => Some(pts as f64 * num as f64 / den as f64),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two groups of pictures at 25 fps in a 1/1000 time base, with B-frames: packets arrive in
    /// decoding order, keyframes at frames 0 and 5.
    const LISTING: &str = "#tb 0: 1/1000
#media_type 0: video
#codec_id 0: h264
0,        -80,          0,       40,     7144, 0x1a5538fa
0,        -40,         80,       40,      512, 0x00000001, F=0x0
0,          0,         40,       40,      512, 0x00000002, F=0x0
0,         40,        160,       40,      512, 0x00000003, F=0x0
0,         80,        120,       40,      512, 0x00000004, F=0x0
0,        120,        200,       40,     6000, 0x00000005
0,        160,        240,       40,      512, 0x00000006, F=0x0";

    fn table() -> FrameTable {
        FrameTable::from_framecrc(LISTING.lines()).unwrap()
    }

    #[test]
    fn orders_frames_for_display_and_finds_keyframes() {
        let t = table();
        assert_eq!(t.len(), 7);
        assert_eq!(t.times_secs(), vec![0.0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.24]);
        assert_eq!(t.keyframes(), &[0, 5]);
        assert!((t.end_secs() - 0.28).abs() < 1e-9);
    }

    #[test]
    fn finds_the_frame_at_a_time() {
        let t = table();
        assert_eq!(t.frame_at(0.0), 0);
        assert_eq!(t.frame_at(0.039), 0);
        assert_eq!(t.frame_at(t.time_secs(3)), 3);
        assert_eq!(t.frame_at(10.0), 6);
        assert_eq!(t.frame_at(-1.0), 0);
    }

    #[test]
    fn snaps_to_keyframes() {
        let t = table();
        assert_eq!(t.keyframe_at_or_before(4), 0);
        assert_eq!(t.keyframe_at_or_before(5), 5);
        assert_eq!(t.keyframe_at_or_before(6), 5);
        assert_eq!(t.next_keyframe(0), Some(5));
        assert_eq!(t.next_keyframe(5), None);
    }

    #[test]
    fn keeps_ffmpeg_times_when_the_video_starts_late() {
        // Video whose first frame is at 0.5 s, because audio starts first: times stay as FFmpeg
        // reports them, so they can be passed to -ss unchanged.
        let listing = "#tb 0: 1/90000\n0, 45000, 45000, 3600, 100, 0x1\n0, 48600, 48600, 3600, 100, 0x2, F=0x0";
        let t = FrameTable::from_framecrc(listing.lines()).unwrap();
        assert!((t.video_start_secs() - 0.5).abs() < 1e-9);
        assert!((t.time_secs(1) - 0.54).abs() < 1e-9);
        assert_eq!(t.frame_at(0.54), 1);
    }

    #[test]
    fn skips_discarded_pre_roll_and_other_streams() {
        let listing = "#tb 0: 1/1000\n0, -40, -40, 40, 100, 0x1, F=0x5\n1, 0, 0, 20, 10, 0x2\n0, 0, 0, 40, 100, 0x3";
        let t = FrameTable::from_framecrc(listing.lines()).unwrap();
        assert_eq!(t.len(), 1);
        assert_eq!(t.time_secs(0), 0.0);
    }

    #[test]
    fn refuses_listings_without_frames_or_time_base() {
        assert!(FrameTable::from_framecrc("#tb 0: 1/1000".lines()).is_err());
        assert!(FrameTable::from_framecrc("0, 0, 0, 40, 100, 0x1".lines()).is_err());
    }
}
