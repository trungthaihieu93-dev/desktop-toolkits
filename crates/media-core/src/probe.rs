//! Reading an MP3's details: tags and stream facts from FFmpeg, and an exact frame count from a
//! stream-copy pass, so the duration is exact even for variable bitrate files without a header.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::error::{MediaError, Result};
use crate::ffmpeg::parse::{FramecrcLine, framecrc_line, input_dump, parse_ratio};
use crate::ffmpeg::{Ffmpeg, StdinMode, run_lines, within_time_limit};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum MpegVersion {
    #[serde(rename = "1")]
    Mpeg1,
    #[serde(rename = "2")]
    Mpeg2,
    #[serde(rename = "2.5")]
    Mpeg25,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Tags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioInfo {
    pub path: PathBuf,
    /// Exact duration of the audio frames: `frame_count * samples_per_frame / sample_rate`.
    pub duration_secs: f64,
    pub frame_count: u64,
    pub sample_rate: u32,
    pub samples_per_frame: u32,
    pub mpeg_version: MpegVersion,
    pub channel_layout: String,
    pub bitrate_kbps: Option<u32>,
    pub tags: Tags,
    pub has_cover_art: bool,
}

impl AudioInfo {
    pub fn frame_duration_secs(&self) -> f64 {
        f64::from(self.samples_per_frame) / f64::from(self.sample_rate)
    }
}

/// How long reading an MP3's details may take. The probe reads the whole file to count its frames,
/// so a multi-hour file on a slow network share needs minutes; a stalled read is given up on.
pub const MP3_PROBE_TIME_LIMIT: std::time::Duration = std::time::Duration::from_secs(600);

/// Reads the details of an MP3 file, giving up after [`MP3_PROBE_TIME_LIMIT`].
pub async fn probe(ff: &Ffmpeg, path: &Path, cancel: &CancellationToken) -> Result<AudioInfo> {
    probe_within(ff, path, cancel, MP3_PROBE_TIME_LIMIT).await
}

/// [`probe`] with its own time limit.
pub async fn probe_within(
    ff: &Ffmpeg,
    path: &Path,
    cancel: &CancellationToken,
    limit: std::time::Duration,
) -> Result<AudioInfo> {
    within_time_limit(path, cancel, limit, |token| async move {
        read_mp3(ff, path, &token).await
    })
    .await
}

async fn read_mp3(ff: &Ffmpeg, path: &Path, cancel: &CancellationToken) -> Result<AudioInfo> {
    if !path.is_file() {
        return Err(MediaError::FileNotFound(path.to_path_buf()));
    }

    // Pass 1: tags on stdout, stream facts in the input dump on stderr.
    let mut metadata = String::new();
    let tags_run = run_lines(
        ff,
        [
            "-hide_banner".as_ref(),
            "-nostdin".as_ref(),
            "-f".as_ref(),
            "mp3".as_ref(),
            "-i".as_ref(),
            path.as_os_str(),
            "-f".as_ref(),
            "ffmetadata".as_ref(),
            "-".as_ref(),
        ],
        cancel,
        StdinMode::Null,
        |line| {
            metadata.push_str(line);
            metadata.push('\n');
        },
    )
    .await?;
    if !tags_run.status.success() {
        if is_not_mp3(&tags_run.stderr) {
            return Err(MediaError::NotMp3(path.to_path_buf()));
        }
        return Err(tags_run.failure());
    }
    let stream =
        parse_input_dump(&tags_run.stderr).ok_or_else(|| MediaError::NotMp3(path.to_path_buf()))?;

    // Pass 2: one line per audio frame, counted without keeping them.
    let mut frames = FrameCounter::default();
    let count_run = run_lines(
        ff,
        [
            "-hide_banner".as_ref(),
            "-nostdin".as_ref(),
            "-nostats".as_ref(),
            "-f".as_ref(),
            "mp3".as_ref(),
            "-i".as_ref(),
            path.as_os_str(),
            "-map".as_ref(),
            "0:a:0".as_ref(),
            "-c".as_ref(),
            "copy".as_ref(),
            "-f".as_ref(),
            "framecrc".as_ref(),
            "-".as_ref(),
        ],
        cancel,
        StdinMode::Null,
        |line| frames.feed(line),
    )
    .await?;
    if !count_run.status.success() {
        return Err(count_run.failure());
    }
    let frames = frames
        .finish()
        .ok_or_else(|| MediaError::NotMp3(path.to_path_buf()))?;

    let mpeg_version = mpeg_version(frames.sample_rate, frames.samples_per_frame)
        .ok_or_else(|| MediaError::NotMp3(path.to_path_buf()))?;
    Ok(AudioInfo {
        path: path.to_path_buf(),
        duration_secs: frames.count as f64 * f64::from(frames.samples_per_frame)
            / f64::from(frames.sample_rate),
        frame_count: frames.count,
        sample_rate: frames.sample_rate,
        samples_per_frame: frames.samples_per_frame,
        mpeg_version,
        channel_layout: frames.channel_layout.unwrap_or(stream.channel_layout),
        bitrate_kbps: stream.bitrate_kbps,
        tags: parse_ffmetadata(&metadata),
        has_cover_art: stream.has_cover_art,
    })
}

fn is_not_mp3(stderr: &str) -> bool {
    stderr.contains("Invalid data found when processing input")
        || stderr.contains("Failed to find two consecutive MPEG audio frames")
}

fn mpeg_version(sample_rate: u32, samples_per_frame: u32) -> Option<MpegVersion> {
    match (samples_per_frame, sample_rate) {
        (1152, 32_000 | 44_100 | 48_000) => Some(MpegVersion::Mpeg1),
        (576, 16_000 | 22_050 | 24_000) => Some(MpegVersion::Mpeg2),
        (576, 8_000 | 11_025 | 12_000) => Some(MpegVersion::Mpeg25),
        _ => None,
    }
}

/// Facts from FFmpeg's input dump on stderr.
#[derive(Debug, PartialEq)]
struct StreamFacts {
    channel_layout: String,
    bitrate_kbps: Option<u32>,
    has_cover_art: bool,
}

/// Reads the MP3 stream's channel layout and bitrate, and whether there is cover art, from lines
/// such as `Stream #0:0: Audio: mp3 (mp3float), 44100 Hz, stereo, fltp, 128 kb/s`.
fn parse_input_dump(stderr: &str) -> Option<StreamFacts> {
    let dump = input_dump(stderr);
    let audio = dump
        .streams
        .iter()
        .find(|s| s.kind == "Audio" && s.description.starts_with("mp3"))?;
    let fields = audio.fields();
    let channel_layout = (*fields.get(2)?).to_owned();
    let stream_kbps = fields
        .iter()
        .find_map(|f| f.strip_suffix(" kb/s"))
        .and_then(|n| n.trim().parse().ok());
    Some(StreamFacts {
        channel_layout,
        bitrate_kbps: stream_kbps.or(dump.bitrate_kbps),
        has_cover_art: dump
            .streams
            .iter()
            .any(|s| s.kind == "Video" && s.is_attached_picture()),
    })
}

/// Parses FFmpeg's metadata format: `;FFMETADATA1`, then `key=value` lines where `=`, `;`, `#`,
/// `\` and newlines inside values are escaped with a backslash.
pub(crate) fn parse_ffmetadata(text: &str) -> Tags {
    let mut tags = Tags::default();
    let mut logical = String::new();
    let mut lines = text.lines().peekable();
    while let Some(raw) = lines.next() {
        logical.push_str(raw);
        // A trailing unescaped backslash continues the value on the next line.
        if ends_with_unescaped_backslash(&logical) && lines.peek().is_some() {
            logical.pop();
            logical.push('\n');
            continue;
        }
        let line = std::mem::take(&mut logical);
        if line.starts_with(';') || line.starts_with('#') || line.starts_with('[') {
            continue;
        }
        if let Some((key, value)) = split_unescaped(&line) {
            let value = unescape(value);
            let value = (!value.trim().is_empty()).then_some(value);
            match key.to_ascii_lowercase().as_str() {
                "title" => tags.title = value,
                "artist" => tags.artist = value,
                "album" => tags.album = value,
                _ => {}
            }
        }
    }
    tags
}

fn ends_with_unescaped_backslash(s: &str) -> bool {
    s.chars().rev().take_while(|&c| c == '\\').count() % 2 == 1
}

fn split_unescaped(line: &str) -> Option<(&str, &str)> {
    let mut escaped = false;
    for (i, c) in line.char_indices() {
        match c {
            '\\' if !escaped => escaped = true,
            '=' if !escaped => return Some((&line[..i], &line[i + 1..])),
            _ => escaped = false,
        }
    }
    None
}

fn unescape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(next) = chars.next() {
                out.push(next);
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Counts `framecrc` packet lines and reads the stream header.
#[derive(Debug, Default)]
struct FrameCounter {
    count: u64,
    timebase: Option<(u64, u64)>,
    sample_rate: Option<u32>,
    channel_layout: Option<String>,
    packet_duration: Option<u64>,
}

#[derive(Debug, PartialEq)]
struct FrameFacts {
    count: u64,
    sample_rate: u32,
    samples_per_frame: u32,
    channel_layout: Option<String>,
}

impl FrameCounter {
    fn feed(&mut self, line: &str) {
        match framecrc_line(line) {
            FramecrcLine::Header {
                key,
                stream: Some(0),
                value,
            } => match key {
                "tb" => self.timebase = parse_ratio(value),
                "sample_rate" => self.sample_rate = value.parse().ok(),
                "channel_layout_name" => self.channel_layout = Some(value.to_owned()),
                _ => {}
            },
            FramecrcLine::Packet(packet) if packet.stream == 0 => {
                self.count += 1;
                if self.packet_duration.is_none() {
                    self.packet_duration = u64::try_from(packet.duration).ok();
                }
            }
            _ => {}
        }
    }

    fn finish(self) -> Option<FrameFacts> {
        let (num, den) = self.timebase?;
        let sample_rate = self.sample_rate?;
        let duration = self.packet_duration?;
        if self.count == 0 || den == 0 {
            return None;
        }
        let samples = duration * num * u64::from(sample_rate) / den;
        Some(FrameFacts {
            count: self.count,
            sample_rate,
            samples_per_frame: u32::try_from(samples).ok()?,
            channel_layout: self.channel_layout,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/ffmpeg-output")
            .join(name);
        std::fs::read_to_string(path).expect("captured FFmpeg output exists")
    }

    #[test]
    fn reads_stream_facts_and_cover_art_from_the_input_dump() {
        let facts = parse_input_dump(&fixture("probe-cbr-44k-stereo-tagged.stderr.txt"));
        assert_eq!(
            facts,
            Some(StreamFacts {
                channel_layout: "stereo".into(),
                bitrate_kbps: Some(128),
                has_cover_art: true,
            })
        );
    }

    #[test]
    fn reads_mono_files_without_cover_art() {
        let facts = parse_input_dump(&fixture("probe-mpeg2-22k-mono.stderr.txt")).unwrap();
        assert_eq!(facts.channel_layout, "mono");
        assert_eq!(facts.bitrate_kbps, Some(48));
        assert!(!facts.has_cover_art);
    }

    #[test]
    fn recognises_files_that_are_not_mp3() {
        let stderr = fixture("probe-not-an-mp3.stderr.txt");
        assert!(is_not_mp3(&stderr));
        assert_eq!(parse_input_dump(&stderr), None);
    }

    #[test]
    fn reads_tags_from_ffmetadata() {
        let tags = parse_ffmetadata(&fixture("probe-cbr-44k-stereo-tagged.stdout.txt"));
        assert_eq!(tags.title.as_deref(), Some("Harbour Session"));
        assert_eq!(tags.artist.as_deref(), Some("Night Owls"));
        assert_eq!(tags.album.as_deref(), Some("Live at the Harbour"));
    }

    #[test]
    fn unescapes_tag_values() {
        let tags = parse_ffmetadata(&fixture("probe-hostile-tags.stdout.txt"));
        assert_eq!(tags.title.as_deref(), Some("../../evil"));
        assert_eq!(tags.artist.as_deref(), Some("a/b\\c"));
        let tags =
            parse_ffmetadata(";FFMETADATA1\ntitle=a\\=b\\;c\\#d\nalbum=line one\\\nline two\n");
        assert_eq!(tags.title.as_deref(), Some("a=b;c#d"));
        assert_eq!(tags.album.as_deref(), Some("line one\nline two"));
    }

    #[test]
    fn empty_tags_are_absent() {
        let tags = parse_ffmetadata(";FFMETADATA1\ntitle=\nencoder=Lavf\n");
        assert_eq!(tags, Tags::default());
    }

    #[test]
    fn counts_frames_and_derives_samples_per_frame() {
        let mut counter = FrameCounter::default();
        for line in fixture("framecrc-head.stdout.txt").lines() {
            counter.feed(line);
        }
        let facts = counter.finish().unwrap();
        assert_eq!(facts.count, 6);
        assert_eq!(facts.sample_rate, 44_100);
        assert_eq!(facts.samples_per_frame, 1152);
        assert_eq!(facts.channel_layout.as_deref(), Some("stereo"));
    }

    #[test]
    fn maps_frame_size_and_rate_to_mpeg_version() {
        assert_eq!(mpeg_version(44_100, 1152), Some(MpegVersion::Mpeg1));
        assert_eq!(mpeg_version(22_050, 576), Some(MpegVersion::Mpeg2));
        assert_eq!(mpeg_version(11_025, 576), Some(MpegVersion::Mpeg25));
        assert_eq!(mpeg_version(44_100, 576), None);
    }
}
